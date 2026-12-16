import type { Prisma } from "../../generated/prisma/client";

export const BOOKING_HOLD_MS = 10 * 60_000;

export async function bookingClock(
  tx: Prisma.TransactionClient,
): Promise<Date> {
  const [clock] = await tx.$queryRaw<
    { now: Date }[]
  >`SELECT clock_timestamp()::timestamptz(3) AS now`;
  return clock.now;
}
