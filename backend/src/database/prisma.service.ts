import { Injectable, Logger, OnModuleDestroy } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PrismaPg } from '@prisma/adapter-pg';
import { Pool } from 'pg';
import type { Environment } from '../config/environment';
import { PrismaClient } from '../generated/prisma/client';

@Injectable()
export class PrismaService extends PrismaClient implements OnModuleDestroy {
  private readonly pool: Pool;
  private readonly logger = new Logger(PrismaService.name);

  constructor(config: ConfigService<Environment, true>) {
    const pool = new Pool({
      connectionString: config.get('DATABASE_URL', { infer: true }),
      connectionTimeoutMillis: 1_000,
    });
    super({ adapter: new PrismaPg(pool) });
    this.pool = pool;
    this.pool.on('error', () => this.logger.warn('An idle PostgreSQL connection was lost'));
  }

  async checkConnection(): Promise<void> {
    const query = { text: 'SELECT 1', query_timeout: 1_000 };
    await this.pool.query(query);
  }

  async onModuleDestroy(): Promise<void> {
    try {
      await this.$disconnect();
    } finally {
      await this.pool.end();
    }
  }
}
