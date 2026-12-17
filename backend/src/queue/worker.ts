import "reflect-metadata";
import { ConfigService } from "@nestjs/config";
import { NestFactory } from "@nestjs/core";
import { collectDefaultMetrics, Gauge, Registry } from "@prometheus-io/client";
import type { Server } from "node:http";
import { EnvironmentValidationError, type Environment } from "../config/environment";
import { createLogger } from "../observability/logging";
import { startMetricsServer } from "../observability/metrics-server";
import { QueueWorkerService } from "./queue-worker.service";
import { WorkerModule } from "./worker.module";

const logger = createLogger("worker");

async function main(): Promise<void> {
  const app = await NestFactory.createApplicationContext(WorkerModule, {
    logger: false,
    abortOnError: false,
  });
  const worker = app.get(QueueWorkerService);
  let exporter: Server | undefined;
  let closing = false;
  async function shutdown(): Promise<void> {
    if (closing) return;
    closing = true;
    exporter?.close();
    try {
      await worker.close();
    } finally {
      await app.close();
    }
  }
  function stop(): void {
    void shutdown().catch(() => {
      logger.error({ event: "shutdown_failed" });
      process.exitCode = 1;
    });
  }
  try {
    const config = app.get<ConfigService<Environment, true>>(ConfigService);
    const token = config.get("METRICS_TOKEN", { infer: true });
    if (token) {
      const registry = new Registry();
      collectDefaultMetrics({ register: registry, prefix: "eventra_" });
      new Gauge({
        name: "eventra_queue_jobs",
        help: "Current job count by queue and state.",
        labelNames: ["queue", "state"],
        registers: [registry],
        async collect() {
          for (const { queue, counts } of await worker.queueCounts()) {
            for (const [state, count] of Object.entries(counts)) this.set({ queue, state }, count);
          }
        },
      });
      exporter = await startMetricsServer(
        registry, config.get("METRICS_HOST", { infer: true }) ?? "127.0.0.1",
        config.get("WORKER_METRICS_PORT", { infer: true }) ?? 9465, token,
      );
    }
    process.once("SIGTERM", stop);
    process.once("SIGINT", stop);
    worker.start(logger);
    logger.info({ event: "worker_started" });
  } catch (error) {
    await shutdown();
    throw error;
  }
}

void main().catch((error: unknown) => {
  logger.error({ event: "startup_failed" },
    error instanceof EnvironmentValidationError ? error.message : "Worker startup failed");
  process.exitCode = 1;
});
