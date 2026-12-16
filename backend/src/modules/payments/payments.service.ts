import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import { randomUUID } from "node:crypto";
import { PrismaService } from "../../database/prisma.service";
import {
  BookingStatus,
  EventStatus,
  PaymentStatus,
  Prisma,
} from "../../generated/prisma/client";
import { bookingClock } from "../bookings/booking-clock";
import { EventAccessService } from "../events/event-access.service";
import { lockPaymentBooking } from "./payment-booking-lock";
import {
  formatVnpayDate,
  VNPAY_AMOUNT_FACTOR,
  VNPAY_MAX_SCALED_AMOUNT,
  VNPAY_MINIMUM_VND,
  VNPAY_PROVIDER,
  vnpayClientIp,
  VnpayGateway,
} from "./vnpay/vnpay-gateway.service";

@Injectable()
export class PaymentsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly events: EventAccessService,
    private readonly gateway: VnpayGateway,
  ) {}

  async startVnpay(userId: string, bookingId: string, address?: string) {
    const candidate = await this.prisma.booking.findUnique({
      where: { id: bookingId, userId },
      select: { eventId: true },
    });
    if (!candidate) throw new NotFoundException("Booking not found");
    this.gateway.assertConfigured();
    const requestIp = vnpayClientIp(address);

    return this.prisma.$transaction(
      async (tx) => {
        const { booking, event } = await lockPaymentBooking(
          tx,
          this.events,
          bookingId,
          candidate.eventId,
        );
        if (booking.userId !== userId)
          throw new NotFoundException("Booking not found");
        const now = await bookingClock(tx);
        if (
          event.status !== EventStatus.ON_SALE ||
          booking.status !== BookingStatus.PENDING_PAYMENT ||
          formatVnpayDate(booking.expiresAt) <= formatVnpayDate(now)
        ) {
          throw new ConflictException("Booking is no longer payable");
        }
        if (
          booking.totalAmount < VNPAY_MINIMUM_VND ||
          booking.totalAmount * VNPAY_AMOUNT_FACTOR > VNPAY_MAX_SCALED_AMOUNT
        ) {
          throw new BadRequestException(
            "Booking amount is outside the supported VNPay range",
          );
        }

        const reviewing = await tx.payment.findFirst({
          where: {
            bookingId,
            provider: VNPAY_PROVIDER,
            status: PaymentStatus.REVIEW_REQUIRED,
          },
          select: { id: true },
        });
        if (reviewing)
          throw new ConflictException(
            "A payment for this booking requires reconciliation",
          );

        const pending = await tx.payment.findFirst({
          where: {
            bookingId,
            provider: VNPAY_PROVIDER,
            status: PaymentStatus.PENDING,
          },
          orderBy: { createdAt: "desc" },
        });
        if (
          pending &&
          (pending.amount !== booking.totalAmount || !pending.requestIp)
        ) {
          throw new ConflictException(
            "The existing payment attempt requires reconciliation",
          );
        }
        const payment =
          pending ??
          (await tx.payment.create({
            data: {
              bookingId,
              provider: VNPAY_PROVIDER,
              merchantReference: randomUUID().replaceAll("-", ""),
              amount: booking.totalAmount,
              requestIp,
              createdAt: now,
            },
          }));
        return {
          paymentId: payment.id,
          merchantReference: payment.merchantReference,
          amount: payment.amount.toString(),
          expiresAt: booking.expiresAt,
          paymentUrl: this.gateway.createPaymentUrl(
            { ...payment, requestIp: payment.requestIp ?? requestIp },
            booking.expiresAt,
          ),
        };
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted },
    );
  }

  async listForBooking(userId: string, bookingId: string) {
    const booking = await this.prisma.booking.findUnique({
      where: { id: bookingId, userId },
      select: { id: true },
    });
    if (!booking) throw new NotFoundException("Booking not found");
    const payments = await this.prisma.payment.findMany({
      where: { bookingId },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      select: {
        id: true,
        provider: true,
        merchantReference: true,
        amount: true,
        status: true,
        createdAt: true,
        paidAt: true,
      },
    });
    return payments.map((payment) => ({
      ...payment,
      amount: payment.amount.toString(),
    }));
  }
}
