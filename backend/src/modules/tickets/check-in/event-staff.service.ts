import { Injectable, NotFoundException } from "@nestjs/common";
import { pageResult, type PageQuery } from "../../../common/http/page.query";
import { PrismaService } from "../../../database/prisma.service";
import {
  OrganizerMemberRole,
  RoleName,
  UserStatus,
  type Prisma,
} from "../../../generated/prisma/client";
import type { AuthenticatedUser } from "../../auth/access/access-token";
import { EventAccessService } from "../../events/event-access.service";
import { OrganizersService } from "../../organizers/organizers.service";

function eligibleStaff(organizerId: string): Prisma.UserWhereInput {
  return {
    status: UserStatus.ACTIVE,
    emailVerifiedAt: { not: null },
    roles: { some: { roleName: RoleName.STAFF } },
    organizerMemberships: {
      some: { organizerId, role: OrganizerMemberRole.STAFF },
    },
  };
}

@Injectable()
export class EventStaffService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly events: EventAccessService,
    private readonly organizers: OrganizersService,
  ) {}

  async list(
    organizerId: string,
    eventId: string,
    user: AuthenticatedUser,
    page: PageQuery,
  ) {
    await this.organizers.assertManaged(organizerId, user);
    const event = await this.prisma.event.findUnique({
      where: { id: eventId, organizerId },
      select: { id: true },
    });
    if (!event) throw new NotFoundException("Event not found");
    const where = { eventId };
    const [items, total] = await Promise.all([
      this.prisma.eventStaff.findMany({
        where,
        orderBy: { userId: "asc" },
        skip: page.skip,
        take: page.limit,
        select: { userId: true },
      }),
      this.prisma.eventStaff.count({ where }),
    ]);
    return pageResult(items, total, page);
  }

  assign(
    organizerId: string,
    eventId: string,
    staffId: string,
    actor: AuthenticatedUser,
  ): Promise<void> {
    return this.events.managedWrite(organizerId, eventId, actor, async (tx) => {
      const staff = await tx.user.findFirst({
        where: { id: staffId, ...eligibleStaff(organizerId) },
        select: { id: true },
      });
      if (!staff)
        throw new NotFoundException("Eligible staff member not found");

      const assigned = await tx.eventStaff.createMany({
        data: { eventId, userId: staffId },
        skipDuplicates: true,
      });
      if (assigned.count)
        await this.audit(
          tx,
          organizerId,
          eventId,
          staffId,
          actor.id,
          "event.staff_assigned",
        );
    });
  }

  remove(
    organizerId: string,
    eventId: string,
    staffId: string,
    actor: AuthenticatedUser,
  ): Promise<void> {
    return this.events.managedWrite(organizerId, eventId, actor, async (tx) => {
      const removed = await tx.eventStaff.deleteMany({
        where: { eventId, userId: staffId },
      });
      if (removed.count)
        await this.audit(
          tx,
          organizerId,
          eventId,
          staffId,
          actor.id,
          "event.staff_removed",
        );
    });
  }

  async canCheckIn(
    tx: Prisma.TransactionClient,
    organizerId: string,
    eventId: string,
    staffId: string,
  ): Promise<boolean> {
    const staff = await tx.eventStaff.findFirst({
      where: { eventId, userId: staffId, user: eligibleStaff(organizerId) },
      select: { userId: true },
    });
    return Boolean(staff);
  }

  private audit(
    tx: Prisma.TransactionClient,
    organizerId: string,
    eventId: string,
    staffId: string,
    actorId: string,
    action: string,
  ) {
    return tx.auditLog.create({
      data: {
        actorId,
        organizerId,
        entityType: "event",
        entityId: eventId,
        action,
        metadata: { staffId },
      },
    });
  }
}
