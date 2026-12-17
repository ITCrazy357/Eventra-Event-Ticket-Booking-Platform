import "reflect-metadata";
import { ConfigService } from "@nestjs/config";
import { NestFactory } from "@nestjs/core";
import type { Server } from "node:http";
import { AppModule } from "./app.module";
import { configureApp } from "./configure-app";
import { EnvironmentValidationError, type Environment } from "./config/environment";
import { PrismaService } from "./database/prisma.service";
import { DependencyHealthService } from "./modules/health/dependency-health.service";
import { ApiMetrics } from "./observability/api-metrics";
import { createLogger } from "./observability/logging";
import { startMetricsServer } from "./observability/metrics-server";

const logger = createLogger("api");

async function bootstrap(): Promise<void> {
  const app = await NestFactory.create(AppModule, { logger: false, abortOnError: false });
  let exporter: Server | undefined;
  try {
    configureApp(app, logger);
    app.enableShutdownHooks();

    const config = app.get<ConfigService<Environment, true>>(ConfigService);
    const token = config.get("METRICS_TOKEN", { infer: true });
    if (token) {
      const metrics = app.get(ApiMetrics);
      metrics.registerRuntimeMetrics(app.get(PrismaService), app.get(DependencyHealthService));
      exporter = await startMetricsServer(
        metrics.registry, config.get("METRICS_HOST", { infer: true }) ?? "127.0.0.1",
        config.get("API_METRICS_PORT", { infer: true }) ?? 9464, token,
      );
      (app.getHttpServer() as Server).once("close", () => exporter?.close());
    }
    await app.listen(
      config.get("PORT", { infer: true }),
      config.get("HOST", { infer: true }),
    );
    logger.info({ event: "api_started" });
  } catch (error) {
    exporter?.close();
    await app.close();
    throw error;
  }
}

void bootstrap().catch((error: unknown) => {
  logger.error({ event: "startup_failed" },
    error instanceof EnvironmentValidationError ? error.message : "API startup failed");
  process.exitCode = 1;
});
