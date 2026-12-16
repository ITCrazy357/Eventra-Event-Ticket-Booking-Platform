import {
  ConflictException,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import { PrismaService } from "../../database/prisma.service";
import { BookingStatus } from "../../generated/prisma/client";
import { EventAccessService } from "../events/event-access.service";
import { bookingClock } from "./booking-clock";
import { lockBooking } from "./lock-booking";
import { releaseBookingHold } from "./release-booking-hold";

type BookingTarget = { id: string; eventId: string };

@Injectable()
export class BookingReleaseService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly events: EventAccessService,
  ) {}

  async cancelOwned(userId: string, id: string): Promise<void> {
    const booking = await this.prisma.booking.findUnique({
      where: { id, userId },
      select: { id: true, eventId: true },
    });
    if (!booking) throw new NotFoundException("Booking not found");
    await this.release(booking, userId);
  }

  expire(booking: BookingTarget): Promise<boolean> {
    return this.release(booking);
  }

  private release(
    { id, eventId }: BookingTarget,
    userId?: string,
  ): Promise<boolean> {
    return this.prisma.transactionWithRetry(async (tx) => {
      await this.events.lockForBooking(tx, eventId);
      const booking = await lockBooking(tx, id, eventId, { userId });
      if (!booking) {
        if (userId) throw new NotFoundException("Booking not found");
        return false;
      }
      if (booking.status !== BookingStatus.PENDING_PAYMENT) {
        if (
          userId &&
          booking.status !== BookingStatus.CANCELLED &&
          booking.status !== BookingStatus.EXPIRED
        ) {
          throw new ConflictException("Booking is no longer pending payment");
        }
        return false;
      }

      const now = await bookingClock(tx);
      const expired = booking.expiresAt <= now;
      if (!userId && !expired) return false;
      const settled = await tx.payment.findFirst({
        where: { bookingId: id, appliedAt: { not: null } },
        select: { id: true },
      });
      if (settled)
        throw new ConflictException(
          "A pending booking with an applied payment requires reconciliation",
        );

      return releaseBookingHold(
        tx,
        id,
        expired ? BookingStatus.EXPIRED : BookingStatus.CANCELLED,
        now,
      );
    });
  }
}
