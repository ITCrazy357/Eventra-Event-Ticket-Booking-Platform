import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import Redis from "ioredis";
import { Pool } from "pg";
import type { Environment } from "../config/environment";

type DependencyStatus = "up" | "down";

export interface DependencyChecks {
  postgres: DependencyStatus;
  redis: DependencyStatus;
}

const CHECK_TIMEOUT_MS = 1_000;

@Injectable()
export class DependencyHealthService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(DependencyHealthService.name);
  private readonly postgres: Pool;
  private readonly redis: Redis;

  constructor(config: ConfigService<Environment, true>) {
    this.postgres = new Pool({
      connectionString: config.get("DATABASE_URL", { infer: true }),
      connectionTimeoutMillis: CHECK_TIMEOUT_MS,
      query_timeout: CHECK_TIMEOUT_MS,
      max: 2,
    });
    this.postgres.on("error", () =>
      this.logger.warn("An idle PostgreSQL connection was lost"),
    );

    this.redis = new Redis(config.get("REDIS_URL", { infer: true }), {
      lazyConnect: true,
      enableOfflineQueue: false,
      autoResendUnfulfilledCommands: false,
      connectTimeout: CHECK_TIMEOUT_MS,
      commandTimeout: CHECK_TIMEOUT_MS,
    });
  }

  onModuleInit(): void {
    void this.redis
      .connect()
      .catch(() => this.logger.warn("Initial Redis connection failed"));
  }

  async onModuleDestroy(): Promise<void> {
    this.redis.disconnect();
    await this.postgres.end();
  }

  async check(): Promise<DependencyChecks> {
    const [postgres, redis] = await Promise.allSettled([
      this.postgres.query("SELECT 1"),
      this.redis.ping(),
    ]);

    return {
      postgres: postgres.status === "fulfilled" ? "up" : "down",
      redis:
        redis.status === "fulfilled" && redis.value === "PONG" ? "up" : "down",
    };
  }
}
