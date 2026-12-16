import type { Booking, BookingItem } from "../../generated/prisma/client";

type BookingSummary = Pick<
  Booking,
  "id" | "eventId" | "status" | "totalAmount" | "createdAt" | "expiresAt"
>;

export function bookingSummary({
  id,
  eventId,
  status,
  totalAmount,
  createdAt,
  expiresAt,
}: BookingSummary) {
  return {
    id,
    eventId,
    status,
    totalAmount: totalAmount.toString(),
    createdAt,
    expiresAt,
  };
}

export function bookingDetails(
  booking: BookingSummary & { items: BookingItem[] },
) {
  return {
    ...bookingSummary(booking),
    items: booking.items.map(({ id, ticketTypeId, quantity, unitPrice }) => ({
      id,
      ticketTypeId,
      quantity,
      unitPrice: unitPrice.toString(),
      lineTotal: (unitPrice * BigInt(quantity)).toString(),
    })),
  };
}
