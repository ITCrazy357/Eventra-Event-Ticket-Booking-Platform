import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import Redis from "ioredis";
import type { Environment } from "../../config/environment";
import { PrismaService } from "../../database/prisma.service";

type DependencyStatus = "up" | "down";

export interface DependencyChecks {
  postgres: DependencyStatus;
  redis: DependencyStatus;
}

const CHECK_TIMEOUT_MS = 1_000;

@Injectable()
export class DependencyHealthService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(DependencyHealthService.name);
  private readonly redis: Redis;

  constructor(
    config: ConfigService<Environment, true>,
    private readonly postgres: PrismaService,
  ) {
    this.redis = new Redis(config.get("REDIS_URL", { infer: true }), {
      lazyConnect: true,
      enableOfflineQueue: false,
      autoResendUnfulfilledCommands: false,
      connectTimeout: CHECK_TIMEOUT_MS,
      commandTimeout: CHECK_TIMEOUT_MS,
    });
    // Readiness reports Redis outages. Suppress repeated client errors while reconnecting.
    this.redis.on("error", () => undefined);
  }

  onModuleInit(): void {
    void this.redis
      .connect()
      .catch(() => this.logger.warn("Initial Redis connection failed"));
  }

  onModuleDestroy(): void {
    this.redis.disconnect();
  }

  async check(): Promise<DependencyChecks> {
    const [postgres, redis] = await Promise.allSettled([
      this.postgres.checkConnection(),
      this.redis.ping(),
    ]);

    return {
      postgres: postgres.status === "fulfilled" ? "up" : "down",
      redis:
        redis.status === "fulfilled" && redis.value === "PONG" ? "up" : "down",
    };
  }
}
