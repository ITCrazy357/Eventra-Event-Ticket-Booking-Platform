import {
  INestApplication,
  ValidationPipe,
  VersioningType,
} from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { DocumentBuilder, SwaggerModule } from "@nestjs/swagger";
import type { Express, NextFunction, Request, Response } from "express";
import helmet from "helmet";
import type { Logger } from "pino";
import { HttpExceptionFilter } from "./common/http/http-exception.filter";
import { ResponseInterceptor } from "./common/http/response.interceptor";
import type { Environment } from "./config/environment";
import { RealtimeService } from "./modules/realtime/realtime.service";
import { ApiMetrics } from "./observability/api-metrics";

export function configureApp(app: INestApplication, logger?: Logger): void {
  const config = app.get<ConfigService<Environment, true>>(ConfigService);
  if (config.get("TRUST_REVERSE_PROXY", { infer: true })) {
    const express = app.getHttpAdapter().getInstance() as Express;
    express.set("trust proxy", 1);
  }
  const origins = new Set(
    config
      .getOrThrow("CORS_ORIGINS", { infer: true })
      .split(",")
      .map((origin) => origin.trim()),
  );
  app.use(app.get(ApiMetrics).middleware(logger));
  app.use(
    helmet({
      contentSecurityPolicy: { directives: { upgradeInsecureRequests: null } },
    }),
  );
  app.use((request: Request, response: Response, next: NextFunction) => {
    if (!request.headers.origin || origins.has(request.headers.origin))
      return next();
    response
      .status(403)
      .json({ error: { statusCode: 403, message: "Origin not allowed" } });
  });
  app.enableCors({
    origin: [...origins],
    exposedHeaders: [
      "X-Catalog-Cache",
      "Retry-After",
      "Retry-After-ip",
      "Retry-After-user",
      "X-Request-Id",
    ],
  });
  app.get(RealtimeService).attach(app.getHttpServer(), origins);
  app.setGlobalPrefix("api");
  app.enableVersioning({ type: VersioningType.URI, defaultVersion: "1" });
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
    }),
  );
  app.useGlobalFilters(new HttpExceptionFilter());
  app.useGlobalInterceptors(new ResponseInterceptor());

  const swagger = new DocumentBuilder()
    .setTitle("Eventra API")
    .setDescription("Event ticket booking platform")
    .setVersion("1")
    .addBearerAuth()
    .build();

  SwaggerModule.setup("docs", app, () =>
    SwaggerModule.createDocument(app, swagger),
  );
}
