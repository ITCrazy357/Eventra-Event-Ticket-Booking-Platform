import { BadRequestException, ConflictException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../../database/prisma.service';
import { confirmReservedTickets } from '../../../database/ticket-reservations';
import { BookingStatus, EventStatus, OutboxEventType, PaymentStatus, Prisma, type Booking, type Payment } from '../../../generated/prisma/client';
import { bookingClock } from '../../bookings/booking-clock';
import { releaseBookingHold } from '../../bookings/release-booking-hold';
import { EventAccessService } from '../../events/event-access.service';
import { lockPaymentBooking } from '../payment-booking-lock';
import { parseVnpayDate, VNPAY_AMOUNT_FACTOR, VNPAY_PROVIDER, VnpayGateway } from './vnpay-gateway.service';

const IPN = {
  accepted: { RspCode: '00', Message: 'Confirm Success' },
  unknown: { RspCode: '01', Message: 'Order not found' },
  duplicate: { RspCode: '02', Message: 'Order already confirmed' },
  wrongAmount: { RspCode: '04', Message: 'Invalid amount' },
  invalidSignature: { RspCode: '97', Message: 'Invalid signature' },
  retry: { RspCode: '99', Message: 'Unable to process notification' },
} as const;

function reference(fields: ReadonlyMap<string, string>): string | undefined {
  const value = fields.get('vnp_TxnRef');
  return value && /^[A-Za-z0-9]{1,100}$/.test(value) ? value : undefined;
}

function amount(fields: ReadonlyMap<string, string>): bigint | undefined {
  const value = fields.get('vnp_Amount');
  return value && /^\d{1,12}$/.test(value) ? BigInt(value) : undefined;
}

function parseOutcome(fields: ReadonlyMap<string, string>) {
  const responseCode = fields.get('vnp_ResponseCode');
  const transactionStatus = fields.get('vnp_TransactionStatus');
  if (!responseCode || !transactionStatus || !/^\d{2}$/.test(responseCode) || !/^\d{2}$/.test(transactionStatus)) return;

  const successful = responseCode === '00' && transactionStatus === '00';
  const review = !successful && (
    responseCode === '07' || responseCode === '00' || ['00', '04', '05', '06', '07', '09'].includes(transactionStatus)
  );
  if (!successful && !review && transactionStatus !== '02') return;
  const transactionNo = fields.get('vnp_TransactionNo');
  const providerPaymentId = transactionNo && /^[1-9]\d{0,14}$/.test(transactionNo) ? transactionNo : undefined;
  const paidAt = parseVnpayDate(fields.get('vnp_PayDate'));
  if (successful && (!providerPaymentId || !paidAt)) return;

  return { responseCode, transactionStatus, successful, review, providerPaymentId, paidAt };
}

@Injectable()
export class VnpayIpnService {
  private readonly logger = new Logger(VnpayIpnService.name);

  constructor(private readonly prisma: PrismaService, private readonly events: EventAccessService, private readonly gateway: VnpayGateway) {}

  async receive(originalUrl: string) {
    try {
      const fields = this.gateway.verifyQuery(originalUrl);
      if (!fields) return IPN.invalidSignature;
      const merchantReference = reference(fields);
      if (!merchantReference) return IPN.unknown;
      const scaledAmount = amount(fields);
      if (scaledAmount === undefined) return IPN.wrongAmount;
      const outcome = parseOutcome(fields);
      if (!outcome) return IPN.retry;

      const candidate = await this.prisma.payment.findUnique({
        where: { merchantReference, provider: VNPAY_PROVIDER },
        select: { id: true, bookingId: true, booking: { select: { eventId: true } } },
      });
      if (!candidate) return IPN.unknown;

      return await this.prisma.$transaction(async (tx) => {
        const { booking, event } = await lockPaymentBooking(tx, this.events, candidate.bookingId, candidate.booking.eventId);
        const payment = await tx.payment.findUnique({ where: { id: candidate.id } });
        if (!payment) return IPN.unknown;
        if (payment.amount * VNPAY_AMOUNT_FACTOR !== scaledAmount || payment.amount !== booking.totalAmount) return IPN.wrongAmount;
        if (payment.status === PaymentStatus.SUCCESS || payment.status === PaymentStatus.LATE_SUCCESS
          || payment.status === PaymentStatus.REFUND_PENDING || payment.status === PaymentStatus.REFUNDED) return IPN.duplicate;

        const { responseCode, transactionStatus, providerPaymentId, paidAt } = outcome;
        const gatewayState = { responseCode, transactionStatus };
        if (outcome.successful || outcome.review) {
          if (payment.providerPaymentId && providerPaymentId && payment.providerPaymentId !== providerPaymentId) return IPN.retry;
          if (providerPaymentId) {
            const linked = await tx.payment.findUnique({
              where: { provider_providerPaymentId: { provider: VNPAY_PROVIDER, providerPaymentId } }, select: { id: true },
            });
            if (linked && linked.id !== payment.id) return IPN.retry;
          }
        }

        if (outcome.review) {
          if (payment.status === PaymentStatus.REVIEW_REQUIRED) return IPN.duplicate;
          await tx.payment.update({
            where: { id: payment.id }, data: { ...gatewayState, status: PaymentStatus.REVIEW_REQUIRED, providerPaymentId, paidAt },
          });
          return IPN.accepted;
        }
        if (!outcome.successful) {
          if (payment.status !== PaymentStatus.PENDING) return IPN.duplicate;
          await tx.payment.update({ where: { id: payment.id }, data: { ...gatewayState, status: PaymentStatus.FAILED } });
          return IPN.accepted;
        }
        if (!paidAt || !providerPaymentId) return IPN.retry;

        const now = await bookingClock(tx);
        const applied = await tx.payment.findFirst({ where: { bookingId: booking.id, appliedAt: { not: null } }, select: { id: true } });
        const expired = booking.expiresAt <= now;
        const receipt = { ...gatewayState, providerPaymentId, paidAt };
        if (applied || expired || booking.expiresAt <= paidAt || event.status !== EventStatus.ON_SALE
          || booking.status !== BookingStatus.PENDING_PAYMENT) {
          if (expired && !applied && booking.status === BookingStatus.PENDING_PAYMENT) {
            await releaseBookingHold(tx, booking.id, BookingStatus.EXPIRED, now);
          }
          await tx.payment.update({ where: { id: payment.id }, data: { ...receipt, status: PaymentStatus.LATE_SUCCESS } });
          await tx.refundRequest.create({
            data: { paymentId: payment.id, amount: payment.amount, reason: applied ? 'DUPLICATE_PAYMENT' : 'LATE_PAYMENT' },
          });
          return IPN.accepted;
        }

        await this.confirmBooking(tx, booking, payment, receipt, now);
        return IPN.accepted;
      }, { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted });
    } catch {
      this.logger.warn('A VNPay IPN could not be recorded');
      return IPN.retry;
    }
  }

  async readReturn(originalUrl: string) {
    const fields = this.gateway.verifyQuery(originalUrl);
    if (!fields) throw new BadRequestException('Invalid VNPay signature');
    const merchantReference = reference(fields);
    const scaledAmount = amount(fields);
    if (!merchantReference || scaledAmount === undefined) throw new BadRequestException('Invalid VNPay return data');

    const payment = await this.prisma.payment.findUnique({
      where: { merchantReference, provider: VNPAY_PROVIDER },
      select: { amount: true, status: true, booking: { select: { status: true } } },
    });
    if (!payment) throw new NotFoundException('Payment not found');
    if (payment.amount * VNPAY_AMOUNT_FACTOR !== scaledAmount) throw new BadRequestException('Invalid VNPay amount');

    return { merchantReference, paymentStatus: payment.status, bookingStatus: payment.booking.status };
  }

  private async confirmBooking(
    tx: Prisma.TransactionClient,
    booking: Booking,
    payment: Payment,
    receipt: { responseCode: string; transactionStatus: string; providerPaymentId: string; paidAt: Date },
    now: Date,
  ): Promise<void> {
    const items = await tx.bookingItem.findMany({ where: { bookingId: booking.id }, orderBy: { ticketTypeId: 'asc' } });
    const total = items.reduce((sum, item) => sum + item.unitPrice * BigInt(item.quantity), 0n);
    if (!items.length || total !== booking.totalAmount) throw new ConflictException('Booking amounts require reconciliation');

    for (const { ticketTypeId, quantity } of items) await confirmReservedTickets(tx, ticketTypeId, quantity);
    await tx.booking.update({ where: { id: booking.id }, data: { status: BookingStatus.CONFIRMED } });
    await tx.payment.update({ where: { id: payment.id }, data: { ...receipt, appliedAt: now, status: PaymentStatus.SUCCESS } });
    await tx.outboxEvent.create({ data: { bookingId: booking.id, type: OutboxEventType.BOOKING_CONFIRMED } });
  }
}
