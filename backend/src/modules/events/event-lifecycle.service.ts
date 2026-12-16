import {
  BadRequestException,
  ConflictException,
  Injectable,
} from "@nestjs/common";
import { catalogWrite } from "../../database/catalog-write";
import { PrismaService } from "../../database/prisma.service";
import {
  EventStatus,
  type Event,
  type Prisma,
} from "../../generated/prisma/client";
import type { AuthenticatedUser } from "../auth/access/access-token";
import { EventAccessService } from "./event-access.service";
import { EventCancellationService } from "./event-cancellation.service";
import type { EventReviewDto } from "./events.dto";

@Injectable()
export class EventLifecycleService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: EventAccessService,
    private readonly cancellations: EventCancellationService,
  ) {}

  submit(organizerId: string, eventId: string, user: AuthenticatedUser) {
    return this.access.managedWrite(
      organizerId,
      eventId,
      user,
      async (tx, event) => {
        this.access.assertEditable(event);
        await this.assertReadyForPublication(tx, event);
        return this.setStatus(
          tx,
          event,
          user,
          EventStatus.PENDING,
          "event.submitted",
        );
      },
    );
  }

  review(eventId: string, user: AuthenticatedUser, body: EventReviewDto) {
    return catalogWrite(() =>
      this.prisma.$transaction(async (tx) => {
        const event = await this.access.lockEvent(tx, eventId);
        if (event.status !== EventStatus.PENDING)
          throw new ConflictException("Event is not awaiting review");
        if (body.decision === "reject") {
          if (!body.reason)
            throw new BadRequestException(
              "A reason is required when rejecting an event",
            );
          return this.setStatus(
            tx,
            event,
            user,
            EventStatus.REJECTED,
            "event.rejected",
            { reason: body.reason.trim() },
          );
        }
        await this.assertReadyForPublication(tx, event);
        return this.setStatus(
          tx,
          event,
          user,
          EventStatus.PUBLISHED,
          "event.approved",
        );
      }),
    );
  }

  openSales(organizerId: string, eventId: string, user: AuthenticatedUser) {
    return this.access.managedWrite(
      organizerId,
      eventId,
      user,
      async (tx, event) => {
        if (event.status !== EventStatus.PUBLISHED)
          throw new ConflictException(
            "Event must be published before opening sales",
          );
        const now = new Date();
        const active = await tx.ticketType.findMany({
          where: {
            eventId,
            saleStartsAt: { lte: now },
            saleEndsAt: { gt: now },
          },
          select: { inventory: true },
        });
        if (
          now >= event.startsAt ||
          !active.some(
            ({ inventory }) =>
              inventory &&
              inventory.capacity > inventory.reserved + inventory.sold,
          )
        ) {
          throw new ConflictException(
            "No ticket type is currently in its sale window with available inventory",
          );
        }
        return this.setStatus(
          tx,
          event,
          user,
          EventStatus.ON_SALE,
          "event.sales_opened",
        );
      },
    );
  }

  complete(organizerId: string, eventId: string, user: AuthenticatedUser) {
    return this.access.managedWrite(organizerId, eventId, user, (tx, event) => {
      if (event.status !== EventStatus.ON_SALE || event.endsAt > new Date()) {
        throw new ConflictException(
          "Event can only be completed after it ends",
        );
      }
      return this.setStatus(
        tx,
        event,
        user,
        EventStatus.COMPLETED,
        "event.completed",
      );
    });
  }

  cancel(organizerId: string, eventId: string, user: AuthenticatedUser) {
    return this.access.managedWrite(
      organizerId,
      eventId,
      user,
      async (tx, event) => {
        if (event.status === EventStatus.CANCELLED) {
          return {
            event,
            refundRequests: await this.cancellations.countRefunds(tx, eventId),
          };
        }
        if (
          event.status === EventStatus.COMPLETED ||
          event.startsAt <= new Date()
        ) {
          throw new ConflictException(
            "An event can be cancelled before it starts",
          );
        }

        const refundRequests = await this.cancellations.prepare(tx, eventId);
        const updated = await this.setStatus(
          tx,
          event,
          user,
          EventStatus.CANCELLED,
          "event.cancelled",
          { refundRequests },
        );
        return { event: updated, refundRequests };
      },
    );
  }

  private async assertReadyForPublication(
    tx: Prisma.TransactionClient,
    event: Event,
  ): Promise<void> {
    const now = new Date();
    const ticket = await tx.ticketType.findFirst({
      where: {
        eventId: event.id,
        saleEndsAt: { gt: now, lte: event.startsAt },
        inventory: { capacity: { gt: 0 } },
      },
      select: { id: true },
    });
    if (event.startsAt <= now || !ticket) {
      throw new ConflictException(
        "Event requires a future start and at least one ticket type with capacity and a valid sale window",
      );
    }
  }

  private async setStatus(
    tx: Prisma.TransactionClient,
    event: Event,
    user: AuthenticatedUser,
    status: EventStatus,
    action: string,
    metadata?: Prisma.InputJsonObject,
  ) {
    const updated = await tx.event.update({
      where: { id: event.id },
      data: { status },
    });
    await tx.auditLog.create({
      data: {
        actorId: user.id,
        organizerId: event.organizerId,
        entityType: "event",
        entityId: event.id,
        action,
        metadata,
      },
    });
    return updated;
  }
}
