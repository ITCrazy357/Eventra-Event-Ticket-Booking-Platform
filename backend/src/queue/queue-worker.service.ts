import { Injectable } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { DelayedError, Worker, type Job } from "bullmq";
import Redis from "ioredis";
import type { Logger } from "pino";
import type { Environment } from "../config/environment";
import { PrismaService } from "../database/prisma.service";
import { BookingStatus, OutboxEventType } from "../generated/prisma/client";
import { bookingClock } from "../modules/bookings/booking-clock";
import { BookingReleaseService } from "../modules/bookings/booking-release.service";
import { TicketEmailService } from "../modules/tickets/ticket-email.service";
import { TicketIssuanceService } from "../modules/tickets/ticket-issuance.service";
import {
  createQueueRedis,
  createQueues,
  OUTBOX_TYPES,
  QUEUE_NAMES,
  queuePrefix,
  type QueuePayload,
} from "./queues";

const RECONCILE_INTERVAL_MS = 1_000;
const REDIS_RECOVERY_MS = 30_000;
const BATCH_SIZE = 100;

@Injectable()
export class QueueWorkerService {
  private logger?: Logger;
  private readonly workers: Worker<QueuePayload>[] = [];
  private readonly producer: Redis;
  private readonly consumer: Redis;
  private readonly prefix: string;
  private readonly queues: ReturnType<typeof createQueues>;
  private timer?: NodeJS.Timeout;
  private sweeper?: Promise<void>;
  private lastWarning = 0;

  constructor(
    config: ConfigService<Environment, true>,
    private readonly prisma: PrismaService,
    private readonly releases: BookingReleaseService,
    private readonly tickets: TicketIssuanceService,
    private readonly emails: TicketEmailService,
  ) {
    const defaultRedisUrl = config.getOrThrow("REDIS_URL", { infer: true });
    const redisUrl =
      config.get("QUEUE_REDIS_URL", { infer: true }) || defaultRedisUrl;
    this.producer = createQueueRedis({ REDIS_URL: redisUrl });
    this.consumer = new Redis(redisUrl, {
      maxRetriesPerRequest: null,
      connectTimeout: 1_000,
    });
    this.prefix = queuePrefix(config.get("DATABASE_URL", { infer: true }));
    this.queues = createQueues(this.producer, this.prefix);
    this.producer.on("error", () => this.warn());
    this.consumer.on("error", () => this.warn());
    for (const queue of Object.values(this.queues))
      queue.on("error", () => this.warn());
  }

  start(logger?: Logger): void {
    this.logger = logger;
    for (const type of OUTBOX_TYPES) {
      const worker = new Worker<QueuePayload>(
        QUEUE_NAMES[type],
        (job, token) => this.process(type, job, token),
        {
          connection: this.consumer,
          prefix: this.prefix,
        },
      );
      worker.on("error", () => this.warn());
      worker.on("failed", () =>
        this.logger?.warn({ event: "queue_attempt_failed", queue: QUEUE_NAMES[type] }),
      );
      this.workers.push(worker);
    }
    this.timer = setInterval(() => {
      if (this.sweeper || this.producer.status !== "ready") return;
      this.sweeper = this.reconcile()
        .catch(() => this.warn())
        .finally(() => {
          this.sweeper = undefined;
        });
    }, RECONCILE_INTERVAL_MS);
  }

  async queueCounts() {
    return Promise.all(OUTBOX_TYPES.map(async (type) => {
      const { waiting, active, delayed, failed } = await this.queues[type]
        .getJobCounts("waiting", "active", "delayed", "failed");
      return { queue: QUEUE_NAMES[type], counts: { waiting, active, delayed, failed } };
    }));
  }

  async close(): Promise<void> {
    clearInterval(this.timer);
    try {
      await this.sweeper;
      await Promise.all(this.workers.map((worker) => worker.close()));
      await Promise.all(
        Object.values(this.queues).map((queue) => queue.close()),
      );
    } finally {
      this.consumer.disconnect();
      this.producer.disconnect();
    }
  }

  private async reconcile(): Promise<void> {
    const now = await bookingClock(this.prisma);
    const pending = await this.prisma.outboxEvent.findMany({
      where: { processedAt: null, dispatchAfter: { lte: now } },
      orderBy: [{ dispatchAfter: "asc" }, { id: "asc" }],
      take: BATCH_SIZE,
      select: { id: true, type: true, availableAt: true },
    });

    for (const type of OUTBOX_TYPES) {
      const messages = pending.filter((message) => message.type === type);
      if (!messages.length) continue;
      await this.queues[type].addBulk(
        messages.map(({ id, availableAt }) => ({
          name: QUEUE_NAMES[type],
          data: {},
          opts: {
            jobId: id,
            delay: Math.max(0, availableAt.getTime() - now.getTime()),
          },
        })),
      );
      // If enqueue succeeded but marking fails, the same job ID is safe to enqueue again.
      await this.prisma.outboxEvent.updateMany({
        where: { id: { in: messages.map(({ id }) => id) }, processedAt: null },
        data: { dispatchAfter: new Date(now.getTime() + REDIS_RECOVERY_MS) },
      });
    }
  }

  private async process(
    type: OutboxEventType,
    job: Job<QueuePayload>,
    token?: string,
  ): Promise<void> {
    if (!job.id) throw new Error("Outbox job has no ID");
    const message = await this.prisma.outboxEvent.findFirst({
      where: { id: job.id, type, processedAt: null },
      select: {
        id: true,
        bookingId: true,
        availableAt: true,
        booking: { select: { eventId: true, expiresAt: true, status: true } },
      },
    });
    if (!message) return;
    const now = await bookingClock(this.prisma);
    let readyAt = message.availableAt;
    if (readyAt <= now) {
      switch (type) {
        case OutboxEventType.BOOKING_CONFIRMED:
          while (
            await this.tickets.issue({
              ...message,
              eventId: message.booking.eventId,
            })
          ) {
            // Each batch commits before reading the next one.
          }
          return;
        case OutboxEventType.TICKETS_EMAIL: {
          const retryAt = await this.emails.deliver(
            message.id,
            message.bookingId,
          );
          if (!retryAt) return;
          readyAt = retryAt;
          break;
        }
        case OutboxEventType.BOOKING_EXPIRY:
          if (
            message.booking.status === BookingStatus.PENDING_PAYMENT &&
            message.booking.expiresAt > now
          ) {
            readyAt = message.booking.expiresAt;
            break;
          }
          await this.releases.expire({
            id: message.bookingId,
            eventId: message.booking.eventId,
          });
          await this.prisma.outboxEvent.updateMany({
            where: { id: message.id, processedAt: null },
            data: { processedAt: await bookingClock(this.prisma) },
          });
          return;
      }
    }
    // PostgreSQL owns the expiry and email lease clocks.
    await job.moveToDelayed(
      Date.now() + Math.max(100, readyAt.getTime() - now.getTime()),
      token,
    );
    throw new DelayedError();
  }

  private warn(): void {
    if (Date.now() - this.lastWarning < REDIS_RECOVERY_MS) return;
    this.lastWarning = Date.now();
    this.logger?.warn({ event: "queue_or_outbox_unavailable" });
  }
}
