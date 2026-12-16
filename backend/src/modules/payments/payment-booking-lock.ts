import { NotFoundException } from "@nestjs/common";
import type { Prisma } from "../../generated/prisma/client";
import { lockBooking } from "../bookings/lock-booking";
import type { EventAccessService } from "../events/event-access.service";

export async function lockPaymentBooking(
  tx: Prisma.TransactionClient,
  events: EventAccessService,
  bookingId: string,
  eventId: string,
) {
  const event = await events.lockForBooking(tx, eventId);
  const booking = await lockBooking(tx, bookingId, eventId);
  if (!booking) throw new NotFoundException("Booking not found");
  return { event, booking };
}
