import { Injectable, Logger, OnModuleDestroy } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PrismaPg } from '@prisma/adapter-pg';
import { setTimeout as delay } from 'node:timers/promises';
import { Pool } from 'pg';
import type { Environment } from '../config/environment';
import { Prisma, PrismaClient } from '../generated/prisma/client';

const MAX_TRANSACTION_ATTEMPTS = 3;

function isTransactionConflict(error: unknown): boolean {
  if (!(error instanceof Prisma.PrismaClientKnownRequestError)) return false;
  if (error.code === 'P2034') return true;
  if (error.code !== 'P2010') return false;

  // Prisma wraps SQLSTATE in the adapter error when a raw query fails.
  const adapterError = error.meta?.driverAdapterError as { cause?: { originalCode?: string } } | undefined;
  const sqlState = adapterError?.cause?.originalCode;
  return sqlState === '40P01' || sqlState === '40001';
}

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

  poolCounts(): { total: number; idle: number; waiting: number } {
    return { total: this.pool.totalCount, idle: this.pool.idleCount, waiting: this.pool.waitingCount };
  }

  // Use for callbacks whose effects are all inside the database transaction.
  async transactionWithRetry<T>(operation: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> {
    for (let attempt = 1; ; attempt++) {
      try {
        return await this.$transaction(operation, { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted });
      } catch (error) {
        if (attempt === MAX_TRANSACTION_ATTEMPTS || !isTransactionConflict(error)) throw error;
        await delay(attempt * 20 + Math.floor(Math.random() * 20));
      }
    }
  }

  async onModuleDestroy(): Promise<void> {
    try {
      await this.$disconnect();
    } finally {
      await this.pool.end();
    }
  }
}
