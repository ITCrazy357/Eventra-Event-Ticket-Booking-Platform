import {
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import { PrismaService } from "../../../database/prisma.service";
import {
  BookingStatus,
  EventStatus,
  TicketStatus,
  type Event,
  type Prisma,
} from "../../../generated/prisma/client";
import { bookingClock } from "../../bookings/booking-clock";
import { EventAccessService } from "../../events/event-access.service";
import { hashQrToken } from "../ticket-qr.service";
import { EventStaffService } from "./event-staff.service";

const CHECK_IN_EARLY_MS = 2 * 60 * 60_000;

@Injectable()
export class CheckInService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly events: EventAccessService,
    private readonly staff: EventStaffService,
  ) {}

  async scan(eventId: string, staffId: string, token: string) {
    const qrTokenHash = hashQrToken(token);
    const result = await this.prisma.$transaction(async (tx) => {
      const event = await this.events.lockEvent(
        tx,
        eventId,
        undefined,
        "shared",
      );
      if (
        !(await this.staff.canCheckIn(tx, event.organizerId, eventId, staffId))
      ) {
        await this.audit(tx, event, staffId, "STAFF_NOT_ASSIGNED");
        return {
          error: new ForbiddenException(
            "Check-in access is unavailable for this event",
          ),
        };
      }

      const now = await bookingClock(tx);
      if (
        event.status !== EventStatus.ON_SALE ||
        now.getTime() < event.startsAt.getTime() - CHECK_IN_EARLY_MS ||
        now >= event.endsAt
      ) {
        await this.audit(tx, event, staffId, "WINDOW_CLOSED");
        return {
          error: new ConflictException("Check-in is closed for this event"),
        };
      }

      const ticket = await tx.ticket.findUnique({
        where: { qrTokenHash, bookingItem: { eventId } },
        select: { id: true },
      });
      if (!ticket) {
        await this.audit(tx, event, staffId, "TICKET_NOT_FOUND");
        return {
          error: new NotFoundException("Ticket not found for this event"),
        };
      }

      const used = await tx.ticket.updateMany({
        where: {
          id: ticket.id,
          status: TicketStatus.ISSUED,
          bookingItem: {
            eventId,
            booking: { status: BookingStatus.CONFIRMED },
          },
        },
        data: { status: TicketStatus.USED },
      });
      if (used.count !== 1) {
        await this.audit(tx, event, staffId, "TICKET_UNAVAILABLE", ticket.id);
        return {
          error: new ConflictException(
            "Ticket is no longer valid for check-in",
          ),
        };
      }

      const checkIn = await tx.checkIn.create({
        data: { ticketId: ticket.id, staffId, checkedInAt: now },
      });
      await this.audit(tx, event, staffId, "ACCEPTED", ticket.id);
      return { checkIn };
    });
    if (result.error) throw result.error;
    return result.checkIn;
  }

  private audit(
    tx: Prisma.TransactionClient,
    event: Event,
    actorId: string,
    outcome: string,
    ticketId?: string,
  ) {
    return tx.auditLog.create({
      data: {
        actorId,
        organizerId: event.organizerId,
        entityType: ticketId ? "ticket" : "event",
        entityId: ticketId ?? event.id,
        action:
          outcome === "ACCEPTED"
            ? "ticket.checked_in"
            : "ticket.check_in_rejected",
        metadata: { eventId: event.id, outcome },
      },
    });
  }
}
