import { Queue, type JobsOptions } from "bullmq";
import { createHash } from "node:crypto";
import Redis from "ioredis";
import type { Environment } from "../config/environment";
import { OutboxEventType } from "../generated/prisma/client";

export const QUEUE_NAMES = {
  [OutboxEventType.BOOKING_CONFIRMED]: "ticket-issuance",
  [OutboxEventType.TICKETS_EMAIL]: "ticket-email",
  [OutboxEventType.BOOKING_EXPIRY]: "booking-expiry",
} satisfies Record<OutboxEventType, string>;

export const OUTBOX_TYPES = Object.values(OutboxEventType);
export type QueuePayload = Record<string, never>;

export function queuePrefix(databaseUrl: string): string {
  const database = new URL(databaseUrl);
  const namespace = `${database.hostname}:${database.port || "5432"}${database.pathname}/${database.searchParams.get("schema") ?? "public"}`;
  return `eventra-${createHash("sha256").update(namespace).digest("hex").slice(0, 16)}`;
}

export function createQueueRedis(
  config: Pick<Environment, "REDIS_URL" | "QUEUE_REDIS_URL">,
) {
  return new Redis(config.QUEUE_REDIS_URL ?? config.REDIS_URL, {
    connectTimeout: 1_000,
    commandTimeout: 3_000,
    enableOfflineQueue: false,
    autoResendUnfulfilledCommands: false,
    maxRetriesPerRequest: 0,
  });
}

const jobOptions: JobsOptions = {
  attempts: 5,
  backoff: { type: "exponential", delay: 1_000 },
  removeOnComplete: { age: 86_400, count: 1_000 },
};

export function createQueues(
  connection: Redis,
  prefix: string,
): Record<OutboxEventType, Queue<QueuePayload>> {
  const queue = (type: OutboxEventType) =>
    new Queue<QueuePayload>(QUEUE_NAMES[type], {
      connection,
      prefix,
      defaultJobOptions: jobOptions,
    });
  return {
    BOOKING_CONFIRMED: queue(OutboxEventType.BOOKING_CONFIRMED),
    TICKETS_EMAIL: queue(OutboxEventType.TICKETS_EMAIL),
    BOOKING_EXPIRY: queue(OutboxEventType.BOOKING_EXPIRY),
  };
}
