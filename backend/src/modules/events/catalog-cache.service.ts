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

type CacheStatus = "HIT" | "MISS" | "COALESCED" | "BYPASS";

@Injectable()
export class CatalogCacheService implements OnModuleInit, OnModuleDestroy {
  private readonly redis: Redis;
  private readonly logger = new Logger(CatalogCacheService.name);
  private readonly pending = new Map<string, Promise<unknown>>();

  constructor(
    config: ConfigService<Environment, true>,
    private readonly prisma: PrismaService,
  ) {
    this.redis = new Redis(config.get("REDIS_URL", { infer: true }), {
      lazyConnect: true,
      enableOfflineQueue: false,
      autoResendUnfulfilledCommands: false,
      connectTimeout: 1_000,
      commandTimeout: 100,
      maxRetriesPerRequest: 0,
    });
    let reported = false;
    this.redis.on("ready", () => {
      reported = false;
    });
    this.redis.on("error", () => {
      if (reported) return;
      this.logger.warn("Catalog cache unavailable. Reading from PostgreSQL.");
      reported = true;
    });
  }

  onModuleInit(): void {
    void this.redis.connect().catch(() => undefined);
  }

  onModuleDestroy(): void {
    this.redis.disconnect();
  }

  async read<T extends { items: unknown[]; limit: number }>(
    variant: string | undefined,
    load: () => Promise<T>,
  ): Promise<{ data: T; cache: CacheStatus }> {
    if (!variant || this.redis.status !== "ready")
      return { data: await load(), cache: "BYPASS" };

    // The revision changes in the same PostgreSQL transaction as catalog writes.
    const { revision } =
      await this.prisma.catalogCacheRevision.findUniqueOrThrow({
        where: { id: 1 },
      });
    const key = `eventra:catalog:v1:${revision}:${variant}`;
    const entry = await this.redis.get(key).catch(() => undefined);
    if (entry === undefined) return { data: await load(), cache: "BYPASS" };
    if (entry) {
      const cached = this.parse<T>(entry);
      if (cached) return { data: cached, cache: "HIT" };
    }

    const current = this.pending.get(key);
    if (current) return { data: (await current) as T, cache: "COALESCED" };
    const pending = (async () => {
      const data = await load();
      const ttl = 25 + Math.floor(Math.random() * 11);
      await this.redis
        .set(key, JSON.stringify(data), "EX", ttl)
        .catch(() => undefined);
      return data;
    })();
    this.pending.set(key, pending);
    try {
      return { data: await pending, cache: "MISS" };
    } finally {
      this.pending.delete(key);
    }
  }

  private parse<T>(entry: string): T | undefined {
    try {
      const value = JSON.parse(entry);
      if (Array.isArray(value?.items) && value.limit === 20) return value as T;
    } catch {
      // Reload invalid JSON from PostgreSQL.
    }
  }
}
