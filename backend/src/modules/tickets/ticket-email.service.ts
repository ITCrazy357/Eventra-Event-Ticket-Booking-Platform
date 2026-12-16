import { Injectable } from "@nestjs/common";
import { PrismaService } from "../../database/prisma.service";
import {
  BookingStatus,
  EventStatus,
  TicketStatus,
} from "../../generated/prisma/client";
import { MailService } from "../../mail/mail.service";
import { bookingClock } from "../bookings/booking-clock";
import { TicketQrService } from "./ticket-qr.service";

const EMAIL_LEASE_MS = 60_000;
const EMAIL_ATTACHMENT_LIMIT = 20;

@Injectable()
export class TicketEmailService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly qr: TicketQrService,
    private readonly mail: MailService,
  ) {}

  async deliver(id: string, bookingId: string): Promise<Date | undefined> {
    const now = await bookingClock(this.prisma);
    const leaseUntil = new Date(now.getTime() + EMAIL_LEASE_MS);
    const claimed = await this.prisma.outboxEvent.updateMany({
      where: { id, processedAt: null, availableAt: { lte: now } },
      data: { availableAt: leaseUntil },
    });
    if (claimed.count !== 1) {
      const pending = await this.prisma.outboxEvent.findFirst({
        where: { id, processedAt: null },
        select: { availableAt: true },
      });
      return pending?.availableAt;
    }

    const lease = { id, processedAt: null, availableAt: leaseUntil };
    try {
      await this.sendEmail(bookingId);
    } catch {
      await this.prisma.outboxEvent.updateMany({
        where: lease,
        data: { availableAt: now },
      });
      throw new Error("Ticket email delivery failed");
    }
    await this.prisma.outboxEvent.updateMany({
      where: lease,
      data: { processedAt: await bookingClock(this.prisma) },
    });
  }

  private async sendEmail(bookingId: string): Promise<void> {
    const booking = await this.prisma.booking.findUnique({
      where: {
        id: bookingId,
        status: BookingStatus.CONFIRMED,
        event: { status: { not: EventStatus.CANCELLED } },
      },
      select: {
        user: { select: { email: true } },
        event: { select: { title: true } },
      },
    });
    if (!booking) return;

    const tickets = await this.prisma.ticket.findMany({
      where: { bookingItem: { bookingId }, status: TicketStatus.ISSUED },
      take: EMAIL_ATTACHMENT_LIMIT + 1,
      orderBy: { id: "asc" },
      select: { id: true, qrTokenHash: true },
    });
    if (!tickets.length) return;

    const attachments =
      tickets.length > EMAIL_ATTACHMENT_LIMIT
        ? []
        : await Promise.all(
            tickets.map(async (ticket) => ({
              filename: `eventra-${ticket.id}.png`,
              content: await this.qr.png(ticket),
              contentType: "image/png",
            })),
          );
    await this.mail.send({
      to: booking.user.email,
      subject: "Your Eventra tickets",
      text: `Your tickets for ${booking.event.title} are ready.\nBooking: ${bookingId}\n\n${
        attachments.length
          ? "Show the attached QR codes at the event. Keep them private."
          : "Sign in to Eventra and use GET /api/v1/tickets to retrieve your QR codes."
      }`,
      attachments,
    });
  }
}
