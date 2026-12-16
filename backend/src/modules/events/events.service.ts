import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import { catalogWrite } from "../../database/catalog-write";
import { PrismaService } from "../../database/prisma.service";
import type { AuthenticatedUser } from "../auth/access/access-token";
import { OrganizersService } from "../organizers/organizers.service";
import { EventAccessService } from "./event-access.service";
import { EventMediaService } from "./event-media.service";
import type { CreateEventDto, UpdateEventDto } from "./events.dto";

function assertSchedule(startsAt: Date, endsAt: Date): void {
  if (startsAt <= new Date() || endsAt <= startsAt) {
    throw new BadRequestException(
      "The event must start in the future and end after it starts",
    );
  }
}

@Injectable()
export class EventsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly organizers: OrganizersService,
    private readonly access: EventAccessService,
    private readonly media: EventMediaService,
  ) {}

  async create(
    organizerId: string,
    user: AuthenticatedUser,
    body: CreateEventDto,
  ) {
    await this.organizers.assertManaged(organizerId, user);
    const { startsAt: start, endsAt: end, ...details } = body;
    const startsAt = new Date(start);
    const endsAt = new Date(end);
    assertSchedule(startsAt, endsAt);
    return catalogWrite(() =>
      this.prisma.event.create({
        data: { ...details, organizerId, startsAt, endsAt },
      }),
    );
  }

  update(
    organizerId: string,
    eventId: string,
    user: AuthenticatedUser,
    body: UpdateEventDto,
  ) {
    return this.access.managedWrite(
      organizerId,
      eventId,
      user,
      async (tx, event) => {
        this.access.assertEditable(event);
        const { startsAt: start, endsAt: end, ...details } = body;
        const startsAt = start ? new Date(start) : event.startsAt;
        const endsAt = end ? new Date(end) : event.endsAt;
        assertSchedule(startsAt, endsAt);
        if (startsAt < event.startsAt) {
          const conflicts = await tx.ticketType.count({
            where: { eventId, saleEndsAt: { gt: startsAt } },
          });
          if (conflicts)
            throw new ConflictException(
              "A ticket sale window ends after the new event start",
            );
        }
        return tx.event.update({
          where: { id: eventId },
          data: { ...details, startsAt, endsAt },
        });
      },
    );
  }

  async remove(
    organizerId: string,
    eventId: string,
    user: AuthenticatedUser,
  ): Promise<void> {
    const bannerKey = await this.access.managedWrite(
      organizerId,
      eventId,
      user,
      async (tx, event) => {
        this.access.assertEditable(event);
        await tx.ticketInventory.deleteMany({
          where: { ticketType: { eventId } },
        });
        await tx.ticketType.deleteMany({ where: { eventId } });
        await tx.event.delete({ where: { id: eventId } });
        return event.bannerKey;
      },
    );
    await this.media.remove(bannerKey);
  }

  async replaceBanner(
    organizerId: string,
    eventId: string,
    user: AuthenticatedUser,
    file?: Express.Multer.File,
  ) {
    await this.organizers.assertManaged(organizerId, user);
    const candidate = await this.prisma.event.findUnique({
      where: { id: eventId, organizerId },
    });
    if (!candidate) throw new NotFoundException("Event not found");
    this.access.assertEditable(candidate);

    const bannerKey = await this.media.upload(eventId, file);
    let oldKey: string | null;
    try {
      oldKey = await this.access.managedWrite(
        organizerId,
        eventId,
        user,
        async (tx, event) => {
          this.access.assertEditable(event);
          await tx.event.update({
            where: { id: eventId },
            data: { bannerKey },
          });
          return event.bannerKey;
        },
      );
    } catch (error) {
      // A connection failure at commit can leave the new key persisted.
      const saved = await this.prisma.event
        .findUnique({
          where: { id: eventId },
          select: { bannerKey: true },
        })
        .catch(() => undefined);
      if (saved !== undefined && saved?.bannerKey !== bannerKey)
        await this.media.remove(bannerKey);
      throw error;
    }
    await this.media.remove(oldKey);
    return { eventId, hasBanner: true };
  }
}
