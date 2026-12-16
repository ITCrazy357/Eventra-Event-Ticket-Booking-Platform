import {
  ConflictException,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import { catalogWrite } from "../../database/catalog-write";
import { PrismaService } from "../../database/prisma.service";
import { EventStatus, Prisma, type Event } from "../../generated/prisma/client";
import type { AuthenticatedUser } from "../auth/access/access-token";
import { OrganizersService } from "../organizers/organizers.service";

@Injectable()
export class EventAccessService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly organizers: OrganizersService,
  ) {}

  async lockEvent(
    tx: Prisma.TransactionClient,
    eventId: string,
    organizerId?: string,
    mode: "write" | "shared" = "write",
  ): Promise<Event> {
    const scope = organizerId
      ? Prisma.sql`AND organizer_id = ${organizerId}::uuid`
      : Prisma.empty;
    const rowLock =
      mode === "shared" ? Prisma.sql`FOR SHARE` : Prisma.sql`FOR UPDATE`;
    const rows = await tx.$queryRaw<{ id: string }[]>`
      SELECT id FROM events WHERE id = ${eventId}::uuid ${scope} ${rowLock}
    `;
    if (rows.length === 0) throw new NotFoundException("Event not found");
    return tx.event.findUniqueOrThrow({ where: { id: eventId } });
  }

  lockForBooking(
    tx: Prisma.TransactionClient,
    eventId: string,
  ): Promise<Event> {
    return this.lockEvent(tx, eventId, undefined, "shared");
  }

  assertEditable(event: Event): void {
    if (
      event.status !== EventStatus.DRAFT &&
      event.status !== EventStatus.REJECTED
    ) {
      throw new ConflictException(
        "Only draft or rejected events can be edited",
      );
    }
  }

  managedWrite<T>(
    organizerId: string,
    eventId: string,
    user: AuthenticatedUser,
    operation: (tx: Prisma.TransactionClient, event: Event) => Promise<T>,
  ): Promise<T> {
    return catalogWrite(() =>
      this.prisma.transactionWithRetry(async (tx) => {
        await this.organizers.assertManaged(organizerId, user, tx);
        const event = await this.lockEvent(tx, eventId, organizerId);
        return operation(tx, event);
      }),
    );
  }
}
