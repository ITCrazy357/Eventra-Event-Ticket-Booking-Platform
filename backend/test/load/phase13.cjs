const assert = require('node:assert/strict');
const { execFile, spawn } = require('node:child_process');
const { randomBytes } = require('node:crypto');
const { mkdir, mkdtemp, readFile, writeFile } = require('node:fs/promises');
const os = require('node:os');
const { dirname, join, resolve } = require('node:path');
const { setTimeout: delay } = require('node:timers/promises');
const { promisify } = require('node:util');
const { NestFactory } = require('@nestjs/core');
const { Pool } = require('pg');
const { GenericContainer, Wait } = require('testcontainers');
const { runExpiryBatch } = require('./phase13-queue.cjs');

const exec = promisify(execFile);
const backend = join(__dirname, '../..');
const dbName = 'eventra_benchmark_test';
const password = randomBytes(24).toString('hex');
const profiles = ['load', 'stress', 'spike'];
const selection = process.argv[2];
const smoke = selection === 'smoke';
assert.ok(!selection || smoke || profiles.includes(selection), 'Use smoke, load, stress or spike');

const warmup = smoke ? 2 : Number(process.env.BENCH_WARMUP_SECONDS ?? 15);
const measurement = smoke ? 4 : Number(process.env.BENCH_MEASURE_SECONDS ?? 30);
for (const seconds of [warmup, measurement]) {
  assert.ok(Number.isInteger(seconds) && seconds > 0 && seconds <= 600, 'Use durations from 1 to 600 seconds');
}

async function writeJson(path, value) {
  await writeFile(path, JSON.stringify(value, null, 2) + '\n');
}

function runK6(env, rawOutput) {
  return new Promise((resolveRun, reject) => {
    const child = spawn('k6', [
      'run', '--quiet', '--log-output=none', '--out', `json=${rawOutput}`, join(__dirname, 'phase13.k6.js'),
    ], { stdio: 'inherit', env });
    child.once('error', reject);
    child.once('close', (code, signal) => resolveRun(code ?? signal));
  });
}

async function collectResources(pool, postgresId, signal, samples) {
  let previousTime = performance.now();
  let previousCpu = process.cpuUsage();
  while (!signal.aborted) {
    const time = performance.now();
    const cpu = process.cpuUsage();
    const sample = { time: new Date().toISOString(), nodeRssBytes: process.memoryUsage().rss };
    if (samples.length) {
      const usedMicros = cpu.user - previousCpu.user + cpu.system - previousCpu.system;
      sample.nodeCpuPercent = usedMicros / ((time - previousTime) * 1_000) * 100;
    }
    previousTime = time;
    previousCpu = cpu;
    const [connections, stats] = await Promise.allSettled([
      pool.query({
        text: `SELECT count(*)::int AS connections,
                     count(*) FILTER (WHERE state = 'active')::int AS active
               FROM pg_stat_activity WHERE datname = current_database() AND pid <> pg_backend_pid()`,
        query_timeout: 3_000,
      }),
      exec('docker', ['stats', '--no-stream', '--format', '{{json .}}', postgresId], { timeout: 6_000 }),
    ]);
    if (connections.status === 'fulfilled') Object.assign(sample, connections.value.rows[0]);
    if (stats.status === 'fulfilled') {
      const { CPUPerc, MemUsage } = JSON.parse(stats.value.stdout);
      sample.postgresCpu = CPUPerc;
      sample.postgresMemory = MemUsage;
    }
    samples.push(sample);
    await delay(1_000, undefined, { signal }).catch((error) => {
      if (!signal.aborted) throw error;
    });
  }
}

async function runCatalogCase(pool, postgresId, output, base, name, profile, cache) {
  const summary = join(output, `${name}.summary.json`);
  const resources = [];
  const sampler = new AbortController();
  console.log(`Benchmark ${name}`);
  const collection = collectResources(pool, postgresId, sampler.signal, resources);
  let exitCode;
  try {
    exitCode = await runK6({
      ...process.env,
      BENCH_URL: base,
      BENCH_PROFILE: profile,
      BENCH_SUMMARY: summary,
      BENCH_WARMUP: String(warmup),
      BENCH_MEASURE: String(measurement),
    }, join(output, `${name}.raw.json.gz`));
  } finally {
    sampler.abort();
    await collection;
    await writeJson(join(output, `${name}.resources.json`), { profile, cache, exitCode, resources });
  }
  assert.equal(exitCode, 0, `k6 failed for ${name}; see ${summary}`);
  const { metrics } = JSON.parse(await readFile(summary, 'utf8'));
  assert.ok(resources.some((sample) => Number.isInteger(sample.connections) && sample.postgresCpu),
    'No PostgreSQL resource sample was collected');
  const comparisonTag = profile === 'compare' ? '{scenario:measure}' : '';
  const count = metrics[`http_reqs${comparisonTag}`].values.count;
  const hit = metrics[`catalog_list_hit${comparisonTag}`].values.rate;
  assert.ok(cache ? hit > 0 : hit === 0, `Unexpected cache hit rate for ${name}: ${hit}`);
  console.log(`${name}: ${count} requests, ${(hit * 100).toFixed(1)}% list cache hits`);
}

async function runCatalog(pool, postgresId, output) {
  const { AppModule } = require('../../dist/app.module');
  const { configureApp } = require('../../dist/configure-app');
  const { CatalogCacheService } = require('../../dist/modules/events/catalog-cache.service');
  const app = await NestFactory.create(AppModule, { logger: false, abortOnError: false });
  try {
    configureApp(app);
    await app.listen(0, '127.0.0.1');
    const base = `${await app.getUrl()}/api/v1`;
    const cache = app.get(CatalogCacheService);
    async function probe(expected) {
      for (let attempt = 0; attempt < 20; attempt++) {
        const response = await fetch(`${base}/events`, { signal: AbortSignal.timeout(5_000) });
        await response.arrayBuffer();
        if (response.ok && response.headers.get('x-catalog-cache') === expected) return;
        await delay(100);
      }
      throw new Error(`Catalog never returned ${expected}`);
    }
    await probe('HIT');
    const selectedProfiles = selection ? [selection] : profiles;
    for (const profile of selectedProfiles) {
      await runCatalogCase(pool, postgresId, output, base, profile, profile, true);
    }
    if (selection && !smoke) return;
    const pairs = smoke ? 1 : 3;
    let enabled = true;
    for (let pair = 1; pair <= pairs; pair++) {
      // Alternate order to reduce the effect of warmed PostgreSQL buffers and process state.
      for (const state of pair % 2 === 1 ? [true, false] : [false, true]) {
        if (state !== enabled) {
          if (state) cache.onModuleInit();
          else cache.onModuleDestroy();
          enabled = state;
        }
        await probe(state ? 'HIT' : 'BYPASS');
        await runCatalogCase(pool, postgresId, output, base, `cache-${state ? 'on' : 'bypass'}-${pair}`, 'compare', state);
      }
    }
  } finally {
    await app.close();
  }
}

async function main() {
  const root = resolve(process.env.EVENTRA_BENCHMARK_OUTPUT || os.tmpdir());
  await mkdir(root, { recursive: true });
  const output = await mkdtemp(join(root, 'eventra-phase13-'));
  console.log(`Benchmark data: ${output}`);
  const k6 = (await exec('k6', ['version'])).stdout.trim();
  const docker = (await exec('docker', ['info', '--format', '{{json .}}'])).stdout;
  const { NCPU, MemTotal, ServerVersion } = JSON.parse(docker);
  const containers = await Promise.allSettled([
    new GenericContainer('postgres:16')
      .withEnvironment({ POSTGRES_USER: 'eventra', POSTGRES_PASSWORD: password, POSTGRES_DB: dbName })
      .withCopyFilesToContainer([{ source: join(__dirname, 'catalog-fixture.sql'), target: '/catalog-fixture.sql' }])
      .withExposedPorts(5432)
      .withHealthCheck({ test: ['CMD', 'pg_isready', '-h', '127.0.0.1', '-U', 'eventra', '-d', dbName],
        interval: 1_000, timeout: 2_000, retries: 20 })
      .withWaitStrategy(Wait.forHealthCheck()).start(),
    new GenericContainer('redis:7')
      .withExposedPorts(6379).withWaitStrategy(Wait.forLogMessage('Ready to accept connections')).start(),
  ]);
  let pool;
  try {
    const failure = containers.find(({ status }) => status === 'rejected');
    if (failure) throw failure.reason;
    const [postgres, redis] = containers.map(({ value }) => value);
    for (const container of [postgres, redis]) {
      assert.ok(['127.0.0.1', 'localhost'].includes(container.getHost()), 'Use a local Docker daemon');
    }
    const database = `postgresql://eventra:${password}@127.0.0.1:${postgres.getMappedPort(5432)}/${dbName}`;
    const queueUrl = `redis://127.0.0.1:${redis.getMappedPort(6379)}`;
    Object.assign(process.env, {
      DATABASE_URL: database, REDIS_URL: queueUrl, QUEUE_REDIS_URL: queueUrl,
      AUTH_JWT_SECRET: randomBytes(32).toString('hex'), TICKET_QR_SECRET: randomBytes(32).toString('hex'),
    });
    const prisma = join(dirname(require.resolve('prisma/package.json')), 'build', 'index.js');
    await exec(process.execPath, [prisma, 'migrate', 'deploy'], { cwd: backend });
    await exec(process.execPath, [join(backend, 'dist/database/seed.js')], { cwd: backend });
    const fixture = await postgres.exec(['psql', '-U', 'eventra', '-d', dbName, '-f', '/catalog-fixture.sql']);
    assert.equal(fixture.exitCode, 0, fixture.output);
    pool = new Pool({ connectionString: database, max: 2 });
    const { rows: [dataset] } = await pool.query(
      `SELECT count(*)::int AS events, count(*) FILTER (WHERE status IN ('PUBLISHED','ON_SALE','COMPLETED'))::int AS public
       FROM events`,
    );
    await writeJson(join(output, 'environment.json'), {
      os: `${os.type()} ${os.release()} ${os.arch()}`, hostRamBytes: os.totalmem(),
      cpu: os.cpus()[0]?.model, logicalCpus: os.cpus().length, node: process.version, k6,
      docker: { vcpus: NCPU, memoryBytes: MemTotal, version: ServerVersion },
      dataset, warmup, measurement, selection: selection || 'full',
    });
    await runCatalog(pool, postgres.getId(), output);
    if (selection && !smoke) return;
    const count = smoke ? 10 : 200;
    console.log(`Benchmark booking-expiry with ${count} outbox jobs per case`);
    for (const [name, offlineMs] of [['queue-ready', 0], ['queue-resumed', smoke ? 1_000 : 8_000]]) {
      const result = await runExpiryBatch(pool, count, offlineMs);
      await writeJson(join(output, `${name}.json`), result);
    }
  } finally {
    try {
      await pool?.end();
    } finally {
      await Promise.all(containers.flatMap((result) => result.status === 'fulfilled' ? [result.value.stop()] : []));
    }
  }
}

main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
