const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { randomBytes } = require('node:crypto');
const { readdirSync } = require('node:fs');
const { dirname, join } = require('node:path');
const { GenericContainer, Wait } = require('testcontainers');

const password = randomBytes(24).toString('hex');
const database = 'eventra_ci_test';

function run(args, env) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, args, { env, stdio: 'inherit' });
    child.once('error', reject);
    child.once('close', (code, signal) => {
      if (code === 0) resolve();
      else reject(new Error(`${args[0]} failed (${signal ?? code})`));
    });
  });
}

async function main() {
  const containers = [
    new GenericContainer('postgres:16')
      .withEnvironment({ POSTGRES_USER: 'eventra', POSTGRES_PASSWORD: password, POSTGRES_DB: database })
      .withExposedPorts(5432)
      .withHealthCheck({
        test: ['CMD', 'pg_isready', '-h', '127.0.0.1', '-U', 'eventra', '-d', database],
        interval: 1_000, timeout: 2_000, retries: 20,
      })
      .withWaitStrategy(Wait.forHealthCheck()),
    new GenericContainer('redis:7').withExposedPorts(6379).withWaitStrategy(Wait.forLogMessage('Ready to accept connections')),
    new GenericContainer('axllent/mailpit:v1.27.4')
      .withExposedPorts(1025, 8025)
      .withWaitStrategy(Wait.forHttp('/livez', 8025)),
    new GenericContainer('adobe/s3mock:5.1.0')
      .withExposedPorts(9090)
      .withWaitStrategy(Wait.forHttp('/', 9090)),
  ];
  const started = await Promise.allSettled(containers.map((container) => container.withStartupTimeout(90_000).start()));
  try {
    const failure = started.find(({ status }) => status === 'rejected');
    if (failure) throw failure.reason;
    const [postgres, redis, mailpit, s3] = started.map(({ value }) => value);
    const dbPort = postgres.getMappedPort(5432);
    const redisPort = redis.getMappedPort(6379);
    const smtpPort = mailpit.getMappedPort(1025);
    const testDatabase = `postgresql://eventra:${password}@127.0.0.1:${dbPort}/${database}`;
    for (const container of [postgres, redis, mailpit, s3]) {
      assert.ok(['127.0.0.1', 'localhost'].includes(container.getHost()), 'Use a local Docker daemon for Eventra tests');
    }
    const env = {
      ...process.env,
      DATABASE_URL: testDatabase,
      EVENTRA_TEST_DATABASE_URL: testDatabase,
      REDIS_URL: `redis://127.0.0.1:${redisPort}`,
      EVENTRA_TEST_QUEUE_REDIS_URL: `redis://127.0.0.1:${redisPort}`,
      QUEUE_REDIS_URL: `redis://127.0.0.1:${redisPort}`,
      SMTP_HOST: '127.0.0.1',
      SMTP_PORT: String(smtpPort),
      SMTP_USER: '',
      SMTP_PASSWORD: '',
      SMTP_SECURE: 'false',
      EVENTRA_TEST_SMTP_PORT: String(smtpPort),
      EVENTRA_TEST_MAILPIT_PORT: String(mailpit.getMappedPort(8025)),
      EVENTRA_TEST_S3_PORT: String(s3.getMappedPort(9090)),
      S3_ENDPOINT: `http://127.0.0.1:${s3.getMappedPort(9090)}`,
      S3_BUCKET: '',
      S3_REGION: 'us-east-1',
      S3_ACCESS_KEY_ID: '',
      S3_SECRET_ACCESS_KEY: '',
    };
    const prisma = join(dirname(require.resolve('prisma/package.json')), 'build', 'index.js');
    await run([prisma, 'migrate', 'deploy'], env);
    await run([prisma, 'migrate', 'diff', '--from-config-datasource', '--to-schema', 'prisma/schema.prisma', '--exit-code'], env);
    await run(['dist/database/seed.js'], env);
    const tests = readdirSync(__dirname).filter((file) => file.endsWith('.integration.cjs')).sort();
    await run(['--test', '--test-concurrency=1', ...tests.map((file) => join(__dirname, file))], env);
    await run(['--test', join(__dirname, 'purchase.e2e.cjs')], env);
  } finally {
    await Promise.all(started.flatMap((result) => result.status === 'fulfilled' ? [result.value.stop()] : []));
  }
}

main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
