import { releaseReservedTickets } from "../../database/ticket-reservations";
import { BookingStatus, type Prisma } from "../../generated/prisma/client";

type ReleaseStatus = (typeof BookingStatus)["EXPIRED" | "CANCELLED"];

// The caller holds the event and booking locks before attempting this transition.
export async function releaseBookingHold(
  tx: Prisma.TransactionClient,
  id: string,
  status: ReleaseStatus,
  now: Date,
): Promise<boolean> {
  const changed = await tx.booking.updateMany({
    where: {
      id,
      status: BookingStatus.PENDING_PAYMENT,
      ...(status === BookingStatus.EXPIRED && { expiresAt: { lte: now } }),
    },
    data: { status },
  });
  if (changed.count !== 1) return false;

  const items = await tx.bookingItem.findMany({
    where: { bookingId: id },
    orderBy: { ticketTypeId: "asc" },
    select: { ticketTypeId: true, quantity: true },
  });
  for (const { ticketTypeId, quantity } of items)
    await releaseReservedTickets(tx, ticketTypeId, quantity);
  return true;
}
