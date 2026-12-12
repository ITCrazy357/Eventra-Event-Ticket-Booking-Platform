import { Prisma, type Booking } from '../../generated/prisma/client';

export type LockedBooking = Pick<Booking, 'id' | 'userId' | 'status' | 'expiresAt' | 'totalAmount'>;

// Acquire the event lock before calling, then update inventory in ticket type order.
export async function lockBooking(
  tx: Prisma.TransactionClient,
  id: string,
  eventId: string,
  options: { userId?: string; skipLocked?: boolean } = {},
): Promise<LockedBooking | undefined> {
  const owner = options.userId ? Prisma.sql`AND user_id = ${options.userId}::uuid` : Prisma.empty;
  const skipLocked = options.skipLocked ? Prisma.sql`SKIP LOCKED` : Prisma.empty;
  const [booking] = await tx.$queryRaw<LockedBooking[]>`
    SELECT id, user_id AS "userId", status::text AS status,
           expires_at AS "expiresAt", total_amount AS "totalAmount"
    FROM bookings
    WHERE id = ${id}::uuid AND event_id = ${eventId}::uuid ${owner}
    FOR UPDATE ${skipLocked}
  `;
  return booking;
}
