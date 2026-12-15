const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { randomBytes } = require('node:crypto');
const { once } = require('node:events');
const { join } = require('node:path');
const { NestFactory } = require('@nestjs/core');
const { Client } = require('pg');

const database = process.env.EVENTRA_TEST_DATABASE_URL;
assert.ok(database, 'Set EVENTRA_TEST_DATABASE_URL to a local *_test database with catalog fixtures');
const url = new URL(database);
assert.ok(['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) && url.pathname.endsWith('_test'),
  'Use a local *_test database');
Object.assign(process.env, {
  DATABASE_URL: database,
  REDIS_URL: process.env.REDIS_URL || 'redis://127.0.0.1:6380',
  AUTH_JWT_SECRET: randomBytes(32).toString('hex'),
  TICKET_QR_SECRET: randomBytes(32).toString('hex'),
});

const { AppModule } = require('../../dist/app.module');
const { configureApp } = require('../../dist/configure-app');

async function countQueries(base) {
  const query = Client.prototype.query;
  let count = 0;
  Client.prototype.query = function (...args) {
    count++;
    return query.apply(this, args);
  };
  try {
    for (const limit of [1, 25]) {
      count = 0;
      const response = await fetch(`${base}/events?limit=${limit}`, { signal: AbortSignal.timeout(5000) });
      assert.equal(response.status, 200);
      assert.equal((await response.json()).data.items.length, limit);
      console.log(`limit=${limit}: ${count} PostgreSQL queries`);
    }
  } finally {
    Client.prototype.query = query;
  }
}

async function main() {
  const app = await NestFactory.create(AppModule, { logger: ['error', 'warn'], abortOnError: false });
  try {
    configureApp(app);
    await app.listen(0, '127.0.0.1');
    const base = `${await app.getUrl()}/api/v1`;
    await countQueries(base);
    const started = performance.now();
    const first = await fetch(`${base}/events`, { signal: AbortSignal.timeout(5000) });
    assert.equal(first.status, 200);
    await first.arrayBuffer();
    console.log(`First default page: ${(performance.now() - started).toFixed(1)} ms (${first.headers.get('x-catalog-cache') ?? 'no cache'})`);
    for (let run = 1; run <= 3; run++) {
      console.log(`Catalog run ${run}/3`);
      const k6 = spawn('k6', ['run', '--quiet', join(__dirname, 'catalog.k6.js')], {
        stdio: 'inherit', env: { ...process.env, CATALOG_LOAD_URL: base },
      });
      const [code] = await once(k6, 'close');
      assert.equal(code, 0, 'Catalog k6 thresholds failed');
    }
  } finally {
    await app.close();
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
