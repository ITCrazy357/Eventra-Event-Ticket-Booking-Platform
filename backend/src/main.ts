import "reflect-metadata";
import { Logger } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { NestFactory } from "@nestjs/core";
import { AppModule } from "./app.module";
import { configureApp } from "./configure-app";
import type { Environment } from "./config/environment";

async function bootstrap(): Promise<void> {
  const app = await NestFactory.create(AppModule, { abortOnError: false });
  try {
    configureApp(app);
    app.enableShutdownHooks();

    const config = app.get<ConfigService<Environment, true>>(ConfigService);
    await app.listen(
      config.get("PORT", { infer: true }),
      config.get("HOST", { infer: true }),
    );
    Logger.log(`Eventra API listening at ${await app.getUrl()}`, "Bootstrap");
  } catch (error) {
    await app.close();
    throw error;
  }
}

void bootstrap().catch((error: unknown) => {
  Logger.error(
    error instanceof Error ? error.message : "Startup failed",
    undefined,
    "Bootstrap",
  );
  process.exitCode = 1;
});
