const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { after, before, test } = require('node:test');
const { ConfigService } = require('@nestjs/config');
const { Pool } = require('pg');
const { PrismaService } = require('../dist/database/prisma.service');

const database = process.env.EVENTRA_TEST_DATABASE_URL;
assert.ok(database, 'Set EVENTRA_TEST_DATABASE_URL to a disposable PostgreSQL database');
const pool = new Pool({ connectionString: database });
const prisma = new PrismaService(new ConfigService({ DATABASE_URL: database }));
const schema = `concurrency_${randomUUID().replaceAll('-', '')}`;
const inventory = `${schema}.inventory`;

before(async () => {
  await pool.query(`CREATE SCHEMA ${schema}`);
  await pool.query(`CREATE TABLE ${inventory} (
    id integer PRIMARY KEY, capacity integer NOT NULL,
    reserved integer NOT NULL DEFAULT 0 CHECK (reserved BETWEEN 0 AND capacity),
    version integer NOT NULL DEFAULT 0
  )`);
  await pool.query(`INSERT INTO ${inventory} (id, capacity) VALUES (1, 100), (2, 100)`);
});

after(async () => {
  try {
    await prisma.onModuleDestroy();
    await pool.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`);
  } finally {
    await pool.end();
  }
});

async function inTransaction(operation) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN ISOLATION LEVEL READ COMMITTED');
    const result = await operation(client);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

function barrier(participants) {
  const { promise, resolve } = Promise.withResolvers();
  return () => {
    participants--;
    if (participants === 0) resolve();
    return promise;
  };
}

test('an unguarded read and write can accept eight holds for one available ticket', async () => {
  await pool.query(`UPDATE ${inventory} SET capacity = 1, reserved = 0 WHERE id = 1`);
  const afterRead = barrier(8);
  const results = await Promise.all(Array.from({ length: 8 }, () => inTransaction(async (tx) => {
    const { rows: [stock] } = await tx.query(`SELECT capacity, reserved FROM ${inventory} WHERE id = 1`);
    await afterRead();
    assert.ok(stock.reserved < stock.capacity);
    await tx.query(`UPDATE ${inventory} SET reserved = $1 WHERE id = 1`, [stock.reserved + 1]);
    return 'held';
  })));
  const { rows: [stock] } = await pool.query(`SELECT capacity, reserved FROM ${inventory} WHERE id = 1`);
  assert.deepEqual(stock, { capacity: 1, reserved: 1 });
  assert.equal(results.filter((result) => result === 'held').length, 8);
});

test('compare three reservation strategies with 1,000 requests and 10 workers', async () => {
  const pessimistic = () => inTransaction(async (tx) => {
    const { rows: [stock] } = await tx.query(`SELECT capacity, reserved FROM ${inventory} WHERE id = 1 FOR UPDATE`);
    if (stock.reserved >= stock.capacity) return 'soldOut';
    await tx.query(`UPDATE ${inventory} SET reserved = reserved + 1 WHERE id = 1`);
    return 'held';
  });

  let versionConflicts;
  const optimistic = async () => {
    for (let attempt = 0; attempt < 10; attempt++) {
      const { rows: [stock] } = await pool.query(`SELECT capacity, reserved, version FROM ${inventory} WHERE id = 1`);
      if (stock.reserved >= stock.capacity) return 'soldOut';
      const { rowCount } = await pool.query(
        `UPDATE ${inventory} SET reserved = reserved + 1, version = version + 1 WHERE id = 1 AND version = $1`,
        [stock.version],
      );
      if (rowCount === 1) return 'held';
      versionConflicts++;
    }
    return 'contentionLimit';
  };

  const conditional = async () => {
    const { rowCount } = await pool.query(
      `UPDATE ${inventory} SET reserved = reserved + 1 WHERE id = 1 AND reserved < capacity`,
    );
    return rowCount === 1 ? 'held' : 'soldOut';
  };

  for (const reserve of [pessimistic, optimistic, conditional]) {
    await pool.query(`UPDATE ${inventory} SET capacity = 100, reserved = 0, version = 0 WHERE id = 1`);
    versionConflicts = 0;
    const counts = { held: 0, soldOut: 0, contentionLimit: 0 };
    const started = performance.now();
    await Promise.all(Array.from({ length: 10 }, async () => {
      for (let index = 0; index < 100; index++) counts[await reserve()]++;
    }));
    const durationMs = Math.round(performance.now() - started);
    const { rows: [stock] } = await pool.query(`SELECT capacity, reserved FROM ${inventory} WHERE id = 1`);
    assert.deepEqual(stock, { capacity: 100, reserved: 100 });
    assert.equal(counts.held, stock.reserved);
    assert.equal(counts.soldOut + counts.contentionLimit, 900);
    if (reserve !== optimistic) assert.equal(counts.contentionLimit, 0);
    console.log(JSON.stringify({ strategy: reserve.name, ...counts, versionConflicts, durationMs }));
  }
});

test('PostgreSQL aborts one real deadlock and Prisma retries the whole transaction', async () => {
  await pool.query(`UPDATE ${inventory} SET reserved = 0`);
  const afterFirstLock = barrier(2);
  const hold = (tx, id) => tx.$executeRawUnsafe(`UPDATE ${inventory} SET reserved = reserved + 1 WHERE id = $1`, id);
  const attempts = [0, 0];
  await Promise.all(attempts.map((_, index) => prisma.transactionWithRetry(async (tx) => {
    const firstAttempt = ++attempts[index] === 1;
    await hold(tx, index + 1);
    if (firstAttempt) await afterFirstLock();
    await hold(tx, 2 - index);
  })));
  assert.deepEqual(attempts.sort(), [1, 2]);
  assert.deepEqual((await pool.query(`SELECT reserved FROM ${inventory} ORDER BY id`)).rows, [
    { reserved: 2 }, { reserved: 2 },
  ]);
});

test('retry stops after three aborted transactions and propagates unrelated errors immediately', async () => {
  const { rows: [beforeRetry] } = await pool.query(`SELECT reserved FROM ${inventory} WHERE id = 1`);
  let attempts = 0;
  await assert.rejects(prisma.transactionWithRetry(async (tx) => {
    attempts++;
    await tx.$executeRawUnsafe(`UPDATE ${inventory} SET reserved = reserved + 1 WHERE id = 1`);
    await tx.$executeRaw`DO $$ BEGIN RAISE EXCEPTION USING ERRCODE = '40001'; END $$`;
  }), { code: 'P2010' });
  assert.equal(attempts, 3);
  const { rows: [afterRetry] } = await pool.query(`SELECT reserved FROM ${inventory} WHERE id = 1`);
  assert.deepEqual(afterRetry, beforeRetry);

  attempts = 0;
  await assert.rejects(prisma.transactionWithRetry(async (tx) => {
    attempts++;
    await tx.$queryRaw`SELECT 1 / 0`;
  }), { code: 'P2010' });
  assert.equal(attempts, 1);
});
