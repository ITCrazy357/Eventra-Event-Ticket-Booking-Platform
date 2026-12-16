import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import { pageResult } from "../../common/http/page.query";
import { PrismaService } from "../../database/prisma.service";
import { reserveTickets } from "../../database/ticket-reservations";
import {
  BookingStatus,
  EventStatus,
  OutboxEventType,
  Prisma,
} from "../../generated/prisma/client";
import { EventAccessService } from "../events/event-access.service";
import { BOOKING_HOLD_MS, bookingClock } from "./booking-clock";
import { bookingDetails, bookingSummary } from "./booking-response";
import type { BookingQuery, CreateBookingDto } from "./bookings.dto";

const MAX_BOOKING_TOTAL = 9_223_372_036_854_775_807n;
const IDEMPOTENCY_KEY = /^[A-Za-z0-9._:-]{1,128}$/;
const ACTIVE_HOLD_LIMIT = 3;
const BOOKING_ITEMS = {
  items: { orderBy: { ticketTypeId: "asc" } },
} satisfies Prisma.BookingInclude;

@Injectable()
export class BookingsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly events: EventAccessService,
  ) {}

  create(userId: string, key: unknown, body: CreateBookingDto) {
    if (typeof key !== "string" || !IDEMPOTENCY_KEY.test(key)) {
      throw new BadRequestException(
        "A valid Idempotency-Key header is required",
      );
    }
    const eventId = body.eventId.toLowerCase();
    const quantities = new Map(
      body.items.map(({ ticketTypeId, quantity }) => [
        ticketTypeId.toLowerCase(),
        quantity,
      ]),
    );
    if (quantities.size !== body.items.length)
      throw new BadRequestException("Each ticket type must appear only once");

    return this.prisma.transactionWithRetry(async (tx) => {
      // Queue only matching user/key requests, even when the original booking does not exist yet.
      const scope = `eventra:booking:${userId}:${key}`;
      await tx.$queryRaw`SELECT true AS locked FROM pg_advisory_xact_lock(hashtextextended(${scope}, 0))`;
      const existing = await tx.booking.findUnique({
        where: { userId_requestKey: { userId, requestKey: key } },
        include: BOOKING_ITEMS,
      });
      if (existing) {
        const sameItems =
          existing.items.length === quantities.size &&
          existing.items.every(
            ({ ticketTypeId, quantity }) =>
              quantities.get(ticketTypeId) === quantity,
          );
        if (existing.eventId !== eventId || !sameItems)
          throw new ConflictException(
            "Idempotency-Key was already used with different booking details",
          );
        return { booking: bookingDetails(existing), replayed: true };
      }

      const event = await this.events.lockForBooking(tx, eventId);
      if (event.status !== EventStatus.ON_SALE)
        throw new ConflictException("Event is not on sale");

      // Serialize new holds for the same account and event before counting.
      const holdScope = `eventra:active-holds:${userId}:${eventId}`;
      await tx.$queryRaw`SELECT true AS locked FROM pg_advisory_xact_lock(hashtextextended(${holdScope}, 0))`;
      const activeHolds = await tx.booking.count({
        where: {
          userId,
          eventId,
          status: BookingStatus.PENDING_PAYMENT,
          expiresAt: { gt: await bookingClock(tx) },
        },
      });
      if (activeHolds >= ACTIVE_HOLD_LIMIT) {
        throw new ConflictException({
          code: "HOLD_LIMIT",
          message: "Too many active holds for this event",
        });
      }
      const types = await tx.ticketType.findMany({
        where: { eventId, id: { in: [...quantities.keys()] } },
        orderBy: { id: "asc" },
      });
      if (types.length !== quantities.size)
        throw new BadRequestException(
          "Every ticket type must belong to the selected event",
        );

      let totalAmount = 0n;
      const items = types.map((type) => {
        const quantity = quantities.get(type.id)!;
        if (quantity > type.maxPerOrder)
          throw new BadRequestException(
            "Quantity exceeds the limit for a ticket type",
          );
        totalAmount += type.price * BigInt(quantity);
        return { ticketTypeId: type.id, quantity, unitPrice: type.price };
      });
      if (totalAmount > MAX_BOOKING_TOTAL)
        throw new BadRequestException(
          "Booking total exceeds the supported amount",
        );

      for (const { ticketTypeId, quantity } of items)
        await reserveTickets(tx, ticketTypeId, quantity);

      // Check the database clock after any inventory lock waits, before recording the hold.
      const createdAt = await bookingClock(tx);
      if (
        event.startsAt <= createdAt ||
        types.some(
          ({ saleStartsAt, saleEndsAt }) =>
            createdAt < saleStartsAt || createdAt >= saleEndsAt,
        )
      ) {
        throw new ConflictException(
          "A requested ticket type is outside its sale window",
        );
      }

      const expiresAt = new Date(createdAt.getTime() + BOOKING_HOLD_MS);
      const booking = await tx.booking.create({
        data: {
          userId,
          eventId,
          requestKey: key,
          totalAmount,
          createdAt,
          expiresAt,
          items: { createMany: { data: items } },
          outboxEvents: {
            create: {
              type: OutboxEventType.BOOKING_EXPIRY,
              availableAt: expiresAt,
            },
          },
        },
        include: BOOKING_ITEMS,
      });
      return { booking: bookingDetails(booking), replayed: false };
    });
  }

  async list(userId: string, query: BookingQuery) {
    const where = { userId, status: query.status };
    const [items, total] = await this.prisma.$transaction([
      this.prisma.booking.findMany({
        where,
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        skip: query.skip,
        take: query.limit,
      }),
      this.prisma.booking.count({ where }),
    ]);
    return pageResult(items.map(bookingSummary), total, query);
  }

  async findOwned(userId: string, id: string) {
    const booking = await this.prisma.booking.findUnique({
      where: { id, userId },
      include: BOOKING_ITEMS,
    });
    if (!booking) throw new NotFoundException("Booking not found");
    return bookingDetails(booking);
  }
}
