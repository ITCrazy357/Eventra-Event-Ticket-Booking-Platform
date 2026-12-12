import { Injectable, Logger } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { PrismaService } from '../../database/prisma.service';
import { BookingReleaseService } from './booking-release.service';

export const BOOKING_EXPIRATION_JOB = 'booking-expiration';
const EXPIRATION_BATCH_SIZE = 100;

@Injectable()
export class BookingExpirationJob {
  private readonly logger = new Logger(BookingExpirationJob.name);

  constructor(private readonly prisma: PrismaService, private readonly release: BookingReleaseService) {}

  @Cron(CronExpression.EVERY_30_SECONDS, { name: BOOKING_EXPIRATION_JOB, waitForCompletion: true })
  async run(): Promise<number> {
    const due = await this.prisma.$queryRaw<{ id: string; eventId: string }[]>`
      SELECT id, event_id AS "eventId" FROM bookings
      WHERE status = 'PENDING_PAYMENT' AND expires_at <= statement_timestamp()
      ORDER BY expires_at, id LIMIT ${EXPIRATION_BATCH_SIZE}
    `;
    let expired = 0;
    for (const booking of due) {
      try {
        if (await this.release.expire(booking)) expired++;
      } catch (error) {
        const reason = error instanceof Error ? error.message.split('\n')[0] : 'Unknown error';
        this.logger.warn(`Could not expire booking ${booking.id}: ${reason}`);
      }
    }
    return expired;
  }
}
