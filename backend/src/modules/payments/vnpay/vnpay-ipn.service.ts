import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
} from "@nestjs/common";
import { PrismaService } from "../../../database/prisma.service";
import { confirmReservedTickets } from "../../../database/ticket-reservations";
import {
  BookingStatus,
  EventStatus,
  OutboxEventType,
  PaymentStatus,
  type Payment,
  type Prisma,
} from "../../../generated/prisma/client";
import { bookingClock } from "../../bookings/booking-clock";
import type { LockedBooking } from "../../bookings/lock-booking";
import { releaseBookingHold } from "../../bookings/release-booking-hold";
import { EventAccessService } from "../../events/event-access.service";
import { lockPaymentBooking } from "../payment-booking-lock";
import {
  VNPAY_AMOUNT_FACTOR,
  VNPAY_PROVIDER,
  VnpayGateway,
} from "./vnpay-gateway.service";
import {
  readVnpayAmount,
  readVnpayOutcome,
  readVnpayReference,
  type PaymentReceipt,
  type VnpayOutcome,
} from "./vnpay-notification";

const IPN = {
  accepted: { RspCode: "00", Message: "Confirm Success" },
  unknown: { RspCode: "01", Message: "Order not found" },
  duplicate: { RspCode: "02", Message: "Order already confirmed" },
  wrongAmount: { RspCode: "04", Message: "Invalid amount" },
  invalidSignature: { RspCode: "97", Message: "Invalid signature" },
  retry: { RspCode: "99", Message: "Unable to process notification" },
} as const;

const SETTLED_STATUSES: ReadonlySet<PaymentStatus> = new Set([
  PaymentStatus.SUCCESS,
  PaymentStatus.LATE_SUCCESS,
  PaymentStatus.REFUND_PENDING,
  PaymentStatus.REFUNDED,
]);

@Injectable()
export class VnpayIpnService {
  private readonly logger = new Logger(VnpayIpnService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly events: EventAccessService,
    private readonly gateway: VnpayGateway,
  ) {}

  async receive(originalUrl: string) {
    try {
      const fields = this.gateway.verifyQuery(originalUrl);
      if (!fields) return IPN.invalidSignature;
      const merchantReference = readVnpayReference(fields);
      if (!merchantReference) return IPN.unknown;
      const scaledAmount = readVnpayAmount(fields);
      if (scaledAmount === undefined) return IPN.wrongAmount;
      const outcome = readVnpayOutcome(fields);
      if (!outcome) return IPN.retry;

      const candidate = await this.prisma.payment.findUnique({
        where: { merchantReference, provider: VNPAY_PROVIDER },
        select: {
          id: true,
          bookingId: true,
          booking: { select: { eventId: true } },
        },
      });
      if (!candidate) return IPN.unknown;

      return await this.prisma.transactionWithRetry(async (tx) => {
        const { booking, event } = await lockPaymentBooking(
          tx,
          this.events,
          candidate.bookingId,
          candidate.booking.eventId,
        );
        const payment = await tx.payment.findUnique({
          where: { id: candidate.id },
        });
        if (!payment) return IPN.unknown;
        if (
          payment.amount * VNPAY_AMOUNT_FACTOR !== scaledAmount ||
          payment.amount !== booking.totalAmount
        ) {
          return IPN.wrongAmount;
        }
        return this.recordOutcome(tx, booking, event.status, payment, outcome);
      });
    } catch {
      this.logger.warn("A VNPay IPN could not be recorded");
      return IPN.retry;
    }
  }

  async readReturn(originalUrl: string) {
    const fields = this.gateway.verifyQuery(originalUrl);
    if (!fields) throw new BadRequestException("Invalid VNPay signature");
    const merchantReference = readVnpayReference(fields);
    const scaledAmount = readVnpayAmount(fields);
    if (!merchantReference || scaledAmount === undefined)
      throw new BadRequestException("Invalid VNPay return data");

    const payment = await this.prisma.payment.findUnique({
      where: { merchantReference, provider: VNPAY_PROVIDER },
      select: {
        amount: true,
        status: true,
        booking: { select: { status: true } },
      },
    });
    if (!payment) throw new NotFoundException("Payment not found");
    if (payment.amount * VNPAY_AMOUNT_FACTOR !== scaledAmount)
      throw new BadRequestException("Invalid VNPay amount");

    return {
      merchantReference,
      paymentStatus: payment.status,
      bookingStatus: payment.booking.status,
    };
  }

  private async recordOutcome(
    tx: Prisma.TransactionClient,
    booking: LockedBooking,
    eventStatus: EventStatus,
    payment: Payment,
    outcome: VnpayOutcome,
  ) {
    if (SETTLED_STATUSES.has(payment.status)) return IPN.duplicate;

    if (outcome.kind === "failure") {
      if (payment.status !== PaymentStatus.PENDING) return IPN.duplicate;
      await tx.payment.update({
        where: { id: payment.id },
        data: { ...outcome.receipt, status: PaymentStatus.FAILED },
      });
      return IPN.accepted;
    }

    const { providerPaymentId } = outcome.receipt;
    if (providerPaymentId) {
      if (
        payment.providerPaymentId &&
        payment.providerPaymentId !== providerPaymentId
      )
        return IPN.retry;
      const linked = await tx.payment.findUnique({
        where: {
          provider_providerPaymentId: {
            provider: VNPAY_PROVIDER,
            providerPaymentId,
          },
        },
        select: { id: true },
      });
      if (linked && linked.id !== payment.id) return IPN.retry;
    }

    if (outcome.kind === "review") {
      if (payment.status === PaymentStatus.REVIEW_REQUIRED)
        return IPN.duplicate;
      await tx.payment.update({
        where: { id: payment.id },
        data: { ...outcome.receipt, status: PaymentStatus.REVIEW_REQUIRED },
      });
      return IPN.accepted;
    }

    await this.recordSuccessfulPayment(
      tx,
      booking,
      eventStatus,
      payment,
      outcome.receipt,
    );
    return IPN.accepted;
  }

  private async recordSuccessfulPayment(
    tx: Prisma.TransactionClient,
    booking: LockedBooking,
    eventStatus: EventStatus,
    payment: Payment,
    receipt: PaymentReceipt,
  ): Promise<void> {
    const now = await bookingClock(tx);
    const applied = await tx.payment.findFirst({
      where: { bookingId: booking.id, appliedAt: { not: null } },
      select: { id: true },
    });
    const expired = booking.expiresAt <= now;
    const pending = booking.status === BookingStatus.PENDING_PAYMENT;
    const canConfirm =
      !applied &&
      !expired &&
      receipt.paidAt < booking.expiresAt &&
      eventStatus === EventStatus.ON_SALE &&
      pending;
    if (canConfirm) {
      await this.confirmBooking(tx, booking, payment, receipt, now);
      return;
    }

    if (expired && !applied && pending) {
      await releaseBookingHold(tx, booking.id, BookingStatus.EXPIRED, now);
    }
    await tx.payment.update({
      where: { id: payment.id },
      data: { ...receipt, status: PaymentStatus.LATE_SUCCESS },
    });
    await tx.refundRequest.create({
      data: {
        paymentId: payment.id,
        amount: payment.amount,
        reason: applied ? "DUPLICATE_PAYMENT" : "LATE_PAYMENT",
      },
    });
  }

  private async confirmBooking(
    tx: Prisma.TransactionClient,
    booking: LockedBooking,
    payment: Payment,
    receipt: PaymentReceipt,
    now: Date,
  ): Promise<void> {
    const items = await tx.bookingItem.findMany({
      where: { bookingId: booking.id },
      orderBy: { ticketTypeId: "asc" },
    });
    const total = items.reduce(
      (sum, item) => sum + item.unitPrice * BigInt(item.quantity),
      0n,
    );
    if (!items.length || total !== booking.totalAmount)
      throw new ConflictException("Booking amounts require reconciliation");

    for (const { ticketTypeId, quantity } of items)
      await confirmReservedTickets(tx, ticketTypeId, quantity);
    await tx.booking.update({
      where: { id: booking.id },
      data: { status: BookingStatus.CONFIRMED },
    });
    await tx.payment.update({
      where: { id: payment.id },
      data: { ...receipt, appliedAt: now, status: PaymentStatus.SUCCESS },
    });
    await tx.outboxEvent.create({
      data: { bookingId: booking.id, type: OutboxEventType.BOOKING_CONFIRMED },
    });
  }
}
