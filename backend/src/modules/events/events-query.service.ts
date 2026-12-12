import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { pageResult, type PageQuery } from '../../common/http/page.query';
import { PrismaService } from '../../database/prisma.service';
import { EventStatus, type Prisma } from '../../generated/prisma/client';
import type { AuthenticatedUser } from '../auth/access/access-token';
import { OrganizersService } from '../organizers/organizers.service';
import { PUBLIC_EVENT_STATUSES, type ManagedEventQuery, type PublicEventQuery } from './events.dto';

const EVENT_CARD = {
  id: true,
  title: true,
  slug: true,
  status: true,
  startsAt: true,
  endsAt: true,
  bannerKey: true,
  organizer: { select: { id: true, name: true, slug: true } },
  category: { select: { id: true, name: true, slug: true } },
  venue: { select: { id: true, name: true, address: true, timezone: true } },
} satisfies Prisma.EventSelect;

type EventCard = Prisma.EventGetPayload<{ select: typeof EVENT_CARD }>;

function publicCard({ bannerKey, ...card }: EventCard) {
  return { ...card, bannerUrl: bannerKey ? `/api/v1/events/${card.slug}/banner` : null };
}

function searchFilters(query: PublicEventQuery | ManagedEventQuery): Prisma.EventWhereInput {
  const from = query.from ? new Date(query.from) : undefined;
  const to = query.to ? new Date(query.to) : undefined;
  const text = query.q?.trim().replace(/[\\%_]/g, '\\$&');
  if (from && to && from > to) throw new BadRequestException('from must be at or before to');

  return {
    categoryId: query.categoryId,
    startsAt: from || to ? { gte: from, lte: to } : undefined,
    OR: text ? [
      { title: { contains: text, mode: 'insensitive' } },
      { description: { contains: text, mode: 'insensitive' } },
    ] : undefined,
  };
}

@Injectable()
export class EventsQueryService {
  constructor(private readonly prisma: PrismaService, private readonly organizers: OrganizersService) {}

  async listPublic(query: PublicEventQuery) {
    const where = { ...searchFilters(query), status: query.status ?? { in: PUBLIC_EVENT_STATUSES } };
    const result = await this.findPage(where, query);
    return pageResult(result.items.map(publicCard), result.total, query);
  }

  async findPublic(slug: string) {
    const event = await this.prisma.event.findFirst({
      where: { slug, status: { in: PUBLIC_EVENT_STATUSES } },
      select: {
        ...EVENT_CARD,
        description: true,
        ticketTypes: { include: { inventory: true }, orderBy: [{ price: 'asc' }, { id: 'asc' }] },
      },
    });
    if (!event) throw new NotFoundException('Event not found');

    const { description, ticketTypes, ...card } = event;
    const now = new Date();
    return {
      ...publicCard(card),
      description,
      ticketTypes: ticketTypes.map(({ inventory, price, ...ticketType }) => {
        const available = inventory ? inventory.capacity - inventory.reserved - inventory.sold : 0;
        return {
          ...ticketType,
          price: price.toString(),
          available,
          canBook: card.status === EventStatus.ON_SALE && now < card.startsAt
            && ticketType.saleStartsAt <= now && now < ticketType.saleEndsAt && available > 0,
        };
      }),
    };
  }

  async findPublicBanner(slug: string): Promise<string> {
    const event = await this.prisma.event.findFirst({
      where: { slug, status: { in: PUBLIC_EVENT_STATUSES } },
      select: { bannerKey: true },
    });
    if (!event?.bannerKey) throw new NotFoundException('Event banner not found');
    return event.bannerKey;
  }

  async listManaged(organizerId: string, user: AuthenticatedUser, query: ManagedEventQuery) {
    await this.organizers.assertManaged(organizerId, user);
    return this.findPage({ ...searchFilters(query), organizerId, status: query.status }, query);
  }

  async findManaged(organizerId: string, eventId: string, user: AuthenticatedUser) {
    await this.organizers.assertManaged(organizerId, user);
    const event = await this.prisma.event.findUnique({
      where: { id: eventId, organizerId },
      include: {
        ticketTypes: { include: { inventory: true }, orderBy: [{ price: 'asc' }, { id: 'asc' }] },
      },
    });
    if (!event) throw new NotFoundException('Event not found');
    return { ...event, ticketTypes: event.ticketTypes.map((type) => ({ ...type, price: type.price.toString() })) };
  }

  listForReview(query: ManagedEventQuery) {
    return this.findPage({ ...searchFilters(query), status: query.status ?? EventStatus.PENDING }, query);
  }

  private async findPage(where: Prisma.EventWhereInput, query: PageQuery) {
    const [items, total] = await this.prisma.$transaction([
      this.prisma.event.findMany({
        where,
        select: EVENT_CARD,
        orderBy: [{ startsAt: 'asc' }, { id: 'asc' }],
        skip: query.skip,
        take: query.limit,
      }),
      this.prisma.event.count({ where }),
    ]);
    return pageResult(items, total, query);
  }
}
