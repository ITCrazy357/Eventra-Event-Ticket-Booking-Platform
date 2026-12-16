import {
  ConflictException,
  Injectable,
  NotFoundException,
  StreamableFile,
} from "@nestjs/common";
import { pageResult, type PageQuery } from "../../common/http/page.query";
import { PrismaService } from "../../database/prisma.service";
import {
  BookingStatus,
  EventStatus,
  TicketStatus,
} from "../../generated/prisma/client";
import { TicketQrService } from "./ticket-qr.service";

@Injectable()
export class TicketsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly qr: TicketQrService,
  ) {}

  async list(userId: string, page: PageQuery) {
    const where = { bookingItem: { booking: { userId } } };
    const [tickets, total] = await Promise.all([
      this.prisma.ticket.findMany({
        where,
        skip: page.skip,
        take: page.limit,
        orderBy: [{ createdAt: "desc" }, { id: "asc" }],
        select: {
          id: true,
          sequence: true,
          status: true,
          createdAt: true,
          bookingItem: {
            select: {
              bookingId: true,
              booking: {
                select: {
                  status: true,
                  event: {
                    select: {
                      id: true,
                      title: true,
                      slug: true,
                      startsAt: true,
                      status: true,
                    },
                  },
                },
              },
              ticketType: { select: { name: true } },
            },
          },
        },
      }),
      this.prisma.ticket.count({ where }),
    ]);
    const items = tickets.map(({ bookingItem, ...ticket }) => {
      const { bookingId, booking, ticketType } = bookingItem;
      const { event } = booking;
      const canShowQr =
        ticket.status === TicketStatus.ISSUED &&
        booking.status === BookingStatus.CONFIRMED &&
        event.status !== EventStatus.CANCELLED;
      return {
        ...ticket,
        bookingId,
        ticketType,
        event,
        qrUrl: canShowQr ? `/api/v1/tickets/${ticket.id}/qr` : null,
      };
    });
    return pageResult(items, total, page);
  }

  async readQr(userId: string, id: string): Promise<StreamableFile> {
    const ticket = await this.prisma.ticket.findUnique({
      where: { id, bookingItem: { booking: { userId } } },
      select: {
        id: true,
        status: true,
        qrTokenHash: true,
        bookingItem: {
          select: {
            booking: {
              select: { status: true, event: { select: { status: true } } },
            },
          },
        },
      },
    });
    if (!ticket) throw new NotFoundException("Ticket not found");
    const { booking } = ticket.bookingItem;
    if (
      ticket.status !== TicketStatus.ISSUED ||
      booking.status !== BookingStatus.CONFIRMED ||
      booking.event.status === EventStatus.CANCELLED
    ) {
      throw new ConflictException("Ticket is no longer valid");
    }
    return new StreamableFile(await this.qr.png(ticket), { type: "image/png" });
  }
}
