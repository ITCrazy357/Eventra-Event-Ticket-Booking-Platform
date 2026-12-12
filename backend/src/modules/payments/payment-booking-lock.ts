import { NotFoundException } from '@nestjs/common';
import type { Prisma } from '../../generated/prisma/client';
import type { EventAccessService } from '../events/event-access.service';

export async function lockPaymentBooking(tx: Prisma.TransactionClient, events: EventAccessService, bookingId: string, eventId: string) {
  const event = await events.lockForBooking(tx, eventId);
  const [row] = await tx.$queryRaw<{ id: string }[]>`
    SELECT id FROM bookings WHERE id = ${bookingId}::uuid AND event_id = ${eventId}::uuid FOR UPDATE
  `;
  if (!row) throw new NotFoundException('Booking not found');
  const booking = await tx.booking.findUniqueOrThrow({ where: { id: bookingId } });
  return { event, booking };
}
