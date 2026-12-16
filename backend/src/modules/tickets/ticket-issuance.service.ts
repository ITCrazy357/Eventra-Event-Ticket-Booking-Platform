import { Injectable } from "@nestjs/common";
import { randomUUID } from "node:crypto";
import { PrismaService } from "../../database/prisma.service";
import {
  BookingStatus,
  EventStatus,
  OutboxEventType,
  PaymentStatus,
  type Prisma,
} from "../../generated/prisma/client";
import { bookingClock } from "../bookings/booking-clock";
import { lockBooking } from "../bookings/lock-booking";
import { EventAccessService } from "../events/event-access.service";
import { TicketQrService } from "./ticket-qr.service";

const TICKET_BATCH_SIZE = 200;

@Injectable()
export class TicketIssuanceService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly events: EventAccessService,
    private readonly qr: TicketQrService,
  ) {}

  issue(message: {
    id: string;
    bookingId: string;
    eventId: string;
  }): Promise<boolean> {
    return this.prisma.transactionWithRetry(async (tx) => {
      const event = await this.events.lockEvent(
        tx,
        message.eventId,
        undefined,
        "shared",
      );
      const booking = await lockBooking(tx, message.bookingId, message.eventId);
      const pending = await tx.outboxEvent.findFirst({
        where: { id: message.id, processedAt: null },
        select: { id: true },
      });
      if (!pending) return false;

      const now = await bookingClock(tx);
      if (
        !booking ||
        booking.status !== BookingStatus.CONFIRMED ||
        event.status === EventStatus.CANCELLED
      ) {
        await tx.outboxEvent.update({
          where: { id: message.id },
          data: { processedAt: now },
        });
        return false;
      }

      const paid = await tx.payment.findFirst({
        where: {
          bookingId: booking.id,
          status: PaymentStatus.SUCCESS,
          appliedAt: { not: null },
          amount: booking.totalAmount,
        },
        select: { id: true },
      });
      if (!paid)
        throw new Error("Confirmed booking has no matching applied payment");

      const hasMore = await this.issueBatch(tx, booking.id);
      if (hasMore) return true;

      await tx.outboxEvent.createMany({
        data: { bookingId: booking.id, type: OutboxEventType.TICKETS_EMAIL },
        skipDuplicates: true,
      });
      await tx.outboxEvent.update({
        where: { id: message.id },
        data: { processedAt: now },
      });
      return false;
    });
  }

  private async issueBatch(
    tx: Prisma.TransactionClient,
    bookingId: string,
  ): Promise<boolean> {
    const items = await tx.bookingItem.findMany({
      where: { bookingId },
      orderBy: { id: "asc" },
      select: { id: true, quantity: true },
    });
    if (!items.length) throw new Error("Confirmed booking has no ticket items");

    const issued = await tx.ticket.groupBy({
      by: ["bookingItemId"],
      where: { bookingItem: { bookingId } },
      _max: { sequence: true },
    });
    const lastSequence = new Map(
      issued.map((item) => [item.bookingItemId, item._max.sequence ?? 0]),
    );
    const tickets: Prisma.TicketCreateManyInput[] = [];
    let hasMore = false;
    for (const item of items) {
      const first = (lastSequence.get(item.id) ?? 0) + 1;
      const last = Math.min(
        item.quantity,
        first + TICKET_BATCH_SIZE - tickets.length - 1,
      );
      for (let sequence = first; sequence <= last; sequence++) {
        const id = randomUUID();
        tickets.push({
          id,
          bookingItemId: item.id,
          sequence,
          qrTokenHash: this.qr.hashForTicket(id),
        });
      }
      if (last < item.quantity) {
        hasMore = true;
        break;
      }
    }
    if (tickets.length) await tx.ticket.createMany({ data: tickets });
    return hasMore;
  }
}
