import "dotenv/config";
import { Queue } from "bullmq";
import { validateEnvironment } from "../config/environment";
import { createQueueRedis, QUEUE_NAMES, queuePrefix } from "./queues";

async function main(): Promise<void> {
  const [name, id] = process.argv.slice(2);
  if (
    !Object.values<string>(QUEUE_NAMES).includes(name) ||
    !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(id)
  ) {
    throw new Error("Usage: npm run queue:retry -- <queue-name> <outbox-id>");
  }
  const config = validateEnvironment(process.env);
  const connection = createQueueRedis(config);
  connection.on("error", () => undefined);
  const queue = new Queue(name, {
    connection,
    prefix: queuePrefix(config.DATABASE_URL),
  });
  queue.on("error", () => undefined);
  const deadline = setTimeout(() => connection.disconnect(), 5_000);
  try {
    const job = await queue.getJob(id);
    if (!job || !(await job.isFailed()))
      throw new Error("No failed job with that ID");
    await job.retry("failed", {
      resetAttemptsMade: true,
      resetAttemptsStarted: true,
    });
    console.log(`Requeued ${name} job ${id}`);
  } finally {
    clearTimeout(deadline);
    try {
      await queue.close();
    } finally {
      connection.disconnect();
    }
  }
}

void main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : "Could not retry job");
  process.exitCode = 1;
});
