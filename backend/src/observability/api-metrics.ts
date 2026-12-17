import { Injectable, Module } from "@nestjs/common";
import type { RequestHandler } from "express";
import { randomUUID } from "node:crypto";
import type { Logger } from "pino";
import { collectDefaultMetrics, Counter, Gauge, Histogram, Registry } from "@prometheus-io/client";
import type { PrismaService } from "../database/prisma.service";
import type { DependencyHealthService } from "../modules/health/dependency-health.service";

const HTTP_METHODS = new Set(["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"]);
const BOOKING_OUTCOMES = ["held", "replayed", "sold_out", "hold_limit", "rejected", "error"] as const;
type BookingOutcome = (typeof BOOKING_OUTCOMES)[number];

@Injectable()
export class ApiMetrics {
  readonly registry = new Registry();
  private readonly requests = new Histogram({
    name: "eventra_http_request_duration_seconds",
    help: "Elapsed time for HTTP requests including aborted requests.",
    labelNames: ["method", "route", "status_code"],
    buckets: [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10],
    registers: [this.registry],
  });
  private readonly bookings = new Counter({
    name: "eventra_booking_attempts_total",
    help: "Outcomes of authenticated booking requests reaching the booking handler.",
    labelNames: ["outcome"],
    registers: [this.registry],
  });

  constructor() {
    for (const outcome of BOOKING_OUTCOMES) this.bookings.inc({ outcome }, 0);
  }

  middleware(logger?: Logger): RequestHandler {
    return (request, response, next) => {
      const requestId = randomUUID();
      const start = performance.now();
      response.setHeader("X-Request-Id", requestId);
      const record = (statusCode: number) => {
        const method = HTTP_METHODS.has(request.method) ? request.method : "OTHER";
        const route = typeof request.route?.path === "string" ? request.route.path : "unmatched";
        const durationMs = performance.now() - start;
        this.requests.observe({ method, route, status_code: String(statusCode) }, durationMs / 1000);
        logger?.[statusCode >= 500 ? "error" : "info"]({
          event: "http_request",
          requestId, method, route, statusCode, durationMs: Math.round(durationMs * 1000) / 1000,
        });
      };
      response.once("finish", () => record(response.statusCode));
      response.once("close", () => {
        if (!response.writableFinished) record(499);
      });
      next();
    };
  }

  recordBooking(outcome: BookingOutcome): void {
    this.bookings.inc({ outcome });
  }

  registerRuntimeMetrics(postgres: PrismaService, health: DependencyHealthService): void {
    collectDefaultMetrics({ register: this.registry, prefix: "eventra_" });
    new Gauge({
      name: "eventra_postgres_pool_connections",
      help: "PostgreSQL pool connection counts and callers waiting for a connection.",
      labelNames: ["state"],
      registers: [this.registry],
      collect() {
        const { total, idle, waiting } = postgres.poolCounts();
        this.set({ state: "total" }, total);
        this.set({ state: "idle" }, idle);
        this.set({ state: "waiting" }, waiting);
      },
    });
    new Gauge({
      name: "eventra_dependency_up",
      help: "Readiness probe result for each API dependency.",
      labelNames: ["dependency"],
      registers: [this.registry],
      async collect() {
        const { postgres, redis } = await health.check();
        this.set({ dependency: "postgres" }, Number(postgres === "up"));
        this.set({ dependency: "redis" }, Number(redis === "up"));
      },
    });
  }
}

@Module({ providers: [ApiMetrics], exports: [ApiMetrics] })
export class ObservabilityModule {}
