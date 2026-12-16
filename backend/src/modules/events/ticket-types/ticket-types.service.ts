import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import type { AuthenticatedUser } from "../../auth/access/access-token";
import { EventAccessService } from "../event-access.service";
import type {
  CreateTicketTypeDto,
  UpdateTicketTypeDto,
} from "./ticket-types.dto";

const POSTGRES_BIGINT_MAX = 9_223_372_036_854_775_807n;

function parsePrice(value: string): bigint {
  const price = BigInt(value);
  if (price > POSTGRES_BIGINT_MAX)
    throw new BadRequestException("Price is too large");
  return price;
}

function assertSaleWindow(start: Date, end: Date, eventStart: Date): void {
  if (end <= start || end > eventStart) {
    throw new BadRequestException(
      "The sale window must end after it starts and at or before the event start",
    );
  }
}

@Injectable()
export class TicketTypesService {
  constructor(private readonly access: EventAccessService) {}

  create(
    organizerId: string,
    eventId: string,
    user: AuthenticatedUser,
    body: CreateTicketTypeDto,
  ) {
    return this.access.managedWrite(
      organizerId,
      eventId,
      user,
      async (tx, event) => {
        this.access.assertEditable(event);
        const saleStartsAt = new Date(body.saleStartsAt);
        const saleEndsAt = new Date(body.saleEndsAt);
        assertSaleWindow(saleStartsAt, saleEndsAt, event.startsAt);
        const ticket = await tx.ticketType.create({
          data: {
            eventId,
            name: body.name,
            price: parsePrice(body.price),
            saleStartsAt,
            saleEndsAt,
            maxPerOrder: body.maxPerOrder,
            inventory: { create: { capacity: body.capacity } },
          },
          include: { inventory: true },
        });
        return { ...ticket, price: ticket.price.toString() };
      },
    );
  }

  update(
    organizerId: string,
    eventId: string,
    id: string,
    user: AuthenticatedUser,
    body: UpdateTicketTypeDto,
  ) {
    return this.access.managedWrite(
      organizerId,
      eventId,
      user,
      async (tx, event) => {
        this.access.assertEditable(event);
        const ticket = await tx.ticketType.findUnique({
          where: { id, eventId },
        });
        if (!ticket) throw new NotFoundException("Ticket type not found");

        const saleStartsAt = body.saleStartsAt
          ? new Date(body.saleStartsAt)
          : ticket.saleStartsAt;
        const saleEndsAt = body.saleEndsAt
          ? new Date(body.saleEndsAt)
          : ticket.saleEndsAt;
        assertSaleWindow(saleStartsAt, saleEndsAt, event.startsAt);
        if (body.capacity !== undefined) {
          const updated = await tx.$executeRaw`
          UPDATE ticket_inventory SET capacity = ${body.capacity}
          WHERE ticket_type_id = ${id}::uuid AND reserved::bigint + sold <= ${body.capacity}
        `;
          if (updated !== 1)
            throw new ConflictException(
              "Capacity cannot be below reserved and sold tickets",
            );
        }
        const updated = await tx.ticketType.update({
          where: { id },
          data: {
            name: body.name,
            price:
              body.price === undefined ? undefined : parsePrice(body.price),
            saleStartsAt,
            saleEndsAt,
            maxPerOrder: body.maxPerOrder,
          },
          include: { inventory: true },
        });
        return { ...updated, price: updated.price.toString() };
      },
    );
  }

  remove(
    organizerId: string,
    eventId: string,
    id: string,
    user: AuthenticatedUser,
  ): Promise<void> {
    return this.access.managedWrite(
      organizerId,
      eventId,
      user,
      async (tx, event) => {
        this.access.assertEditable(event);
        const ticket = await tx.ticketType.findUnique({
          where: { id, eventId },
          select: { id: true },
        });
        if (!ticket) throw new NotFoundException("Ticket type not found");
        await tx.ticketInventory.deleteMany({ where: { ticketTypeId: id } });
        await tx.ticketType.delete({ where: { id } });
      },
    );
  }
}
