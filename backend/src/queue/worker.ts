import "reflect-metadata";
import { Logger } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import { QueueWorkerService } from "./queue-worker.service";
import { WorkerModule } from "./worker.module";

async function main(): Promise<void> {
  const app = await NestFactory.createApplicationContext(WorkerModule, {
    abortOnError: false,
  });
  const worker = app.get(QueueWorkerService);
  let closing = false;
  async function shutdown(): Promise<void> {
    if (closing) return;
    closing = true;
    try {
      await worker.close();
    } finally {
      await app.close();
    }
  }
  function stop(): void {
    void shutdown().catch(() => {
      Logger.error("Eventra worker shutdown failed");
      process.exitCode = 1;
    });
  }
  process.once("SIGTERM", stop);
  process.once("SIGINT", stop);
  worker.start();
  Logger.log("Eventra queue worker started");
}

void main().catch((error: unknown) => {
  Logger.error(
    error instanceof Error ? error.message : "Worker startup failed",
  );
  process.exitCode = 1;
});
