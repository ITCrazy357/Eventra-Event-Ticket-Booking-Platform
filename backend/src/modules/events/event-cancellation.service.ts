import { ConflictException, Injectable } from "@nestjs/common";
import { releaseReservedTickets } from "../../database/ticket-reservations";
import {
  BookingStatus,
  PaymentStatus,
  TicketStatus,
  type Prisma,
} from "../../generated/prisma/client";

const CANCELLATION_REASON = "EVENT_CANCELLED";

@Injectable()
export class EventCancellationService {
  async prepare(
    tx: Prisma.TransactionClient,
    eventId: string,
  ): Promise<number> {
    // Keep booking state stable while releasing holds and preparing refunds.
    await tx.$queryRaw`SELECT id FROM bookings WHERE event_id = ${eventId}::uuid ORDER BY id FOR UPDATE`;

    await this.releaseHolds(tx, eventId);
    await this.prepareRefunds(tx, eventId);
    await tx.ticket.updateMany({
      where: { status: TicketStatus.ISSUED, bookingItem: { eventId } },
      data: { status: TicketStatus.VOID },
    });

    return this.countRefunds(tx, eventId);
  }

  countRefunds(tx: Prisma.TransactionClient, eventId: string): Promise<number> {
    return tx.refundRequest.count({
      where: { reason: CANCELLATION_REASON, payment: { booking: { eventId } } },
    });
  }

  private async releaseHolds(
    tx: Prisma.TransactionClient,
    eventId: string,
  ): Promise<void> {
    const pending = { eventId, status: BookingStatus.PENDING_PAYMENT };
    const appliedPayment = await tx.payment.findFirst({
      where: { booking: pending, appliedAt: { not: null } },
      select: { id: true },
    });
    if (appliedPayment)
      throw new ConflictException(
        "A pending booking with an applied payment requires reconciliation",
      );

    const held = await tx.bookingItem.groupBy({
      by: ["ticketTypeId"],
      where: { booking: pending },
      _sum: { quantity: true },
      orderBy: { ticketTypeId: "asc" },
    });
    for (const item of held) {
      await releaseReservedTickets(
        tx,
        item.ticketTypeId,
        item._sum.quantity ?? 0,
      );
    }
    await tx.booking.updateMany({
      where: pending,
      data: { status: BookingStatus.CANCELLED },
    });
  }

  private async prepareRefunds(
    tx: Prisma.TransactionClient,
    eventId: string,
  ): Promise<void> {
    const confirmed = { eventId, status: BookingStatus.CONFIRMED };
    const bookings = await tx.booking.findMany({
      where: confirmed,
      select: {
        id: true,
        totalAmount: true,
        payments: {
          where: {
            status: PaymentStatus.SUCCESS,
            appliedAt: { not: null },
            amount: { gt: 0 },
          },
          select: { id: true, amount: true },
        },
      },
    });
    const paid = bookings.flatMap((booking) => {
      const [payment] = booking.payments;
      if (payment)
        return [
          {
            bookingId: booking.id,
            paymentId: payment.id,
            amount: payment.amount,
          },
        ];
      if (booking.totalAmount > 0n)
        throw new ConflictException(
          "A confirmed booking is missing its applied payment",
        );
      return [];
    });

    if (paid.length) {
      await tx.refundRequest.createMany({
        data: paid.map(({ paymentId, amount }) => ({
          paymentId,
          amount,
          reason: CANCELLATION_REASON,
        })),
        skipDuplicates: true,
      });
      await tx.payment.updateMany({
        where: { id: { in: paid.map(({ paymentId }) => paymentId) } },
        data: { status: PaymentStatus.REFUND_PENDING },
      });
      await tx.booking.updateMany({
        where: { id: { in: paid.map(({ bookingId }) => bookingId) } },
        data: { status: BookingStatus.REFUND_PENDING },
      });
    }
    await tx.booking.updateMany({
      where: confirmed,
      data: { status: BookingStatus.CANCELLED },
    });
  }
}
