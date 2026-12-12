import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { PrismaService } from '../../database/prisma.service';
import { BookingStatus, EventStatus, OutboxEventType, TicketStatus } from '../../generated/prisma/client';
import { MailService } from '../../mail/mail.service';
import { bookingClock } from '../bookings/booking-clock';
import { TicketIssuanceService } from './ticket-issuance.service';
import { TicketQrService } from './ticket-qr.service';

export const TICKET_DELIVERY_JOB = 'ticket-delivery';
const MESSAGE_BATCH_SIZE = 20;
const DELIVERY_RETRY_MS = 60_000;
const EMAIL_ATTACHMENT_LIMIT = 20;

@Injectable()
export class TicketDeliveryJob {
  private readonly logger = new Logger(TicketDeliveryJob.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly issuance: TicketIssuanceService,
    private readonly qr: TicketQrService,
    private readonly mail: MailService,
  ) {}

  @Cron('*/10 * * * * *', { name: TICKET_DELIVERY_JOB, waitForCompletion: true })
  async run(): Promise<void> {
    const confirmed = await this.pending(OutboxEventType.BOOKING_CONFIRMED);
    for (const message of confirmed) {
      try {
        await this.issuance.issue({ id: message.id, bookingId: message.bookingId, eventId: message.booking.eventId });
      } catch {
        const availableAt = new Date((await bookingClock(this.prisma)).getTime() + DELIVERY_RETRY_MS);
        await this.prisma.outboxEvent.updateMany({
          where: { id: message.id, processedAt: null, availableAt: message.availableAt }, data: { availableAt },
        });
        this.logger.warn(`Could not issue tickets for booking ${message.bookingId}`);
      }
    }

    const emails = await this.pending(OutboxEventType.TICKETS_EMAIL);
    for (const { id, bookingId } of emails) await this.deliverEmail(id, bookingId);
  }

  private async pending(type: OutboxEventType) {
    const now = await bookingClock(this.prisma);
    return this.prisma.outboxEvent.findMany({
      where: { type, processedAt: null, availableAt: { lte: now } },
      orderBy: [{ availableAt: 'asc' }, { id: 'asc' }], take: MESSAGE_BATCH_SIZE,
      select: { id: true, bookingId: true, availableAt: true, booking: { select: { eventId: true } } },
    });
  }

  private async deliverEmail(id: string, bookingId: string): Promise<void> {
    const now = await bookingClock(this.prisma);
    const leaseUntil = new Date(now.getTime() + DELIVERY_RETRY_MS);
    const claimed = await this.prisma.outboxEvent.updateMany({
      where: { id, processedAt: null, availableAt: { lte: now } }, data: { availableAt: leaseUntil },
    });
    if (claimed.count !== 1) return;

    try {
      await this.sendEmail(bookingId);
      await this.prisma.outboxEvent.updateMany({
        where: { id, processedAt: null, availableAt: leaseUntil }, data: { processedAt: await bookingClock(this.prisma) },
      });
    } catch {
      this.logger.warn(`Could not send tickets for booking ${bookingId}`);
    }
  }

  private async sendEmail(bookingId: string): Promise<void> {
    const booking = await this.prisma.booking.findUnique({
      where: { id: bookingId, status: BookingStatus.CONFIRMED, event: { status: { not: EventStatus.CANCELLED } } },
      select: { user: { select: { email: true } }, event: { select: { title: true } } },
    });
    if (!booking) return;

    const tickets = await this.prisma.ticket.findMany({
      where: { bookingItem: { bookingId }, status: TicketStatus.ISSUED },
      take: EMAIL_ATTACHMENT_LIMIT + 1, orderBy: { id: 'asc' }, select: { id: true, qrTokenHash: true },
    });
    if (!tickets.length) return;

    const attachments = tickets.length > EMAIL_ATTACHMENT_LIMIT ? [] : await Promise.all(tickets.map(async (ticket) => ({
      filename: `eventra-${ticket.id}.png`, content: await this.qr.png(ticket), contentType: 'image/png',
    })));
    await this.mail.send({
      to: booking.user.email,
      subject: 'Your Eventra tickets',
      text: `Your tickets for ${booking.event.title} are ready.\nBooking: ${bookingId}\n\n${attachments.length
        ? 'Show the attached QR codes at the event. Keep them private.'
        : 'Sign in to Eventra and use GET /api/v1/tickets to retrieve your QR codes.'}`,
      attachments,
    });
  }
}
