const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const { Writable } = require('node:stream');
const { after, before, test } = require('node:test');
const { Body, Controller, Get, Module, Post } = require('@nestjs/common');
const { Test } = require('@nestjs/testing');
const { IsString } = require('class-validator');

const testEnvironment = {
  HOST: '127.0.0.1',
  PORT: '3000',
  DATABASE_URL: 'postgresql://test:test@127.0.0.1:1/eventra',
  REDIS_URL: 'redis://127.0.0.1:1',
  AUTH_JWT_SECRET: 'test-only-eventra-foundation-secret',
  TICKET_QR_SECRET: 'a'.repeat(64),
};

Object.assign(process.env, testEnvironment);

const { AppModule } = require('../dist/app.module');
const { configureApp } = require('../dist/configure-app');
const { validateEnvironment } = require('../dist/config/environment');
const { DependencyHealthService } = require('../dist/modules/health/dependency-health.service');
const { ApiMetrics } = require('../dist/observability/api-metrics');
const { createLogger } = require('../dist/observability/logging');
const { startMetricsServer } = require('../dist/observability/metrics-server');

class ValidationDto {}
IsString()(ValidationDto.prototype, 'name');

class TestController {
  validate(body) {
    return body;
  }

  unexpectedError() {
    throw new Error('private diagnostic');
  }

  lookup() {
    return { status: 'ok' };
  }
}

Controller('test-only')(TestController);
Post()(TestController.prototype, 'validate', Object.getOwnPropertyDescriptor(TestController.prototype, 'validate'));
Body()(TestController.prototype, 'validate', 0);
Reflect.defineMetadata('design:paramtypes', [ValidationDto], TestController.prototype, 'validate');
Get('error')(TestController.prototype, 'unexpectedError', Object.getOwnPropertyDescriptor(TestController.prototype, 'unexpectedError'));
Get('lookup/:id')(TestController.prototype, 'lookup', Object.getOwnPropertyDescriptor(TestController.prototype, 'lookup'));

class TestModule {}
Module({ imports: [AppModule], controllers: [TestController] })(TestModule);

let app;
let baseUrl;
let checks = { postgres: 'up', redis: 'up' };
const records = [];
const logger = createLogger('api', new Writable({
  write(chunk, encoding, done) {
    records.push(JSON.parse(chunk.toString()));
    done();
  },
}));

before(async () => {
  const module = await Test.createTestingModule({ imports: [TestModule] })
    .overrideProvider(DependencyHealthService)
    .useValue({ check: async () => checks })
    .compile();

  app = module.createNestApplication({ logger: false });
  configureApp(app, logger);
  await app.listen(0, '127.0.0.1');
  baseUrl = await app.getUrl();
});

after(async () => app?.close());

test('environment validation supplies defaults and rejects invalid settings', () => {
  const { DATABASE_URL, REDIS_URL, AUTH_JWT_SECRET, TICKET_QR_SECRET } = testEnvironment;
  const required = { DATABASE_URL, REDIS_URL, AUTH_JWT_SECRET, TICKET_QR_SECRET };
  assert.deepEqual(validateEnvironment(required), {
    HOST: '127.0.0.1', PORT: 3000, ...required,
    CORS_ORIGINS: 'http://localhost:5173,http://127.0.0.1:5173,http://localhost:3000,http://127.0.0.1:3000',
    SMTP_HOST: '127.0.0.1', SMTP_PORT: 1026, SMTP_SECURE: false, SMTP_FROM: 'no-reply@eventra.test',
  });
  assert.throws(() => validateEnvironment({ PORT: '65536' }), /PORT, DATABASE_URL, REDIS_URL, AUTH_JWT_SECRET/);
  assert.throws(() => validateEnvironment({ ...required, DATABASE_URL: 'postgresql://localhost' }), /database name/);
  assert.throws(() => validateEnvironment({ ...required, REDIS_URL: 'redis://localhost/not-a-number' }), /numeric database index/);
  assert.throws(() => validateEnvironment({ ...required, TICKET_QR_SECRET: 'invalid' }), /TICKET_QR_SECRET/);
  assert.throws(() => validateEnvironment({ ...required, CORS_ORIGINS: '*' }), /exact HTTP or HTTPS origins/);
  assert.throws(() => validateEnvironment({ ...required, CORS_ORIGINS: 'https://eventra.test/path' }), /exact HTTP or HTTPS origins/);
});

test('the actual entry point exits with invalid configuration', () => {
  const result = spawnSync(process.execPath, ['dist/main.js'], {
    env: { ...process.env, ...testEnvironment, PORT: 'invalid' },
    encoding: 'utf8',
    timeout: 10_000,
  });
  assert.equal(result.error, undefined);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /Invalid or missing environment variables: PORT/);
});

test('v1 liveness and readiness use the success envelope', async () => {
  const live = await fetch(`${baseUrl}/api/v1/health/live`);
  const ready = await fetch(`${baseUrl}/api/v1/health/ready`);

  assert.equal(live.status, 200);
  assert.deepEqual(await live.json(), { data: { status: 'ok' } });
  assert.equal(ready.status, 200);
  assert.deepEqual(await ready.json(), {
    data: { status: 'ok', checks: { postgres: 'up', redis: 'up' } },
  });
});

test('liveness stays up and readiness returns 503 when a dependency is down', async () => {
  checks = { postgres: 'up', redis: 'down' };
  try {
    const ready = await fetch(`${baseUrl}/api/v1/health/ready`);
    assert.equal(ready.status, 503);
    assert.deepEqual(await ready.json(), {
      error: {
        statusCode: 503, message: 'Dependencies unavailable',
        path: '/api/v1/health/ready', checks,
      },
    });
    const live = await fetch(`${baseUrl}/api/v1/health/live`);
    assert.equal(live.status, 200);
  } finally {
    checks = { postgres: 'up', redis: 'up' };
  }
});

test('unknown versions and validation errors use the error envelope', async () => {
  const missing = await fetch(`${baseUrl}/api/v2/health/live`);
  assert.equal(missing.status, 404);
  assert.equal((await missing.json()).error.path, '/api/v2/health/live');

  const invalid = await fetch(`${baseUrl}/api/v1/test-only`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ name: 42, extra: true }),
  });
  assert.equal(invalid.status, 400);
  assert.deepEqual((await invalid.json()).error.message.sort(), [
    'name must be a string', 'property extra should not exist',
  ]);
});

test('unexpected errors keep diagnostics out of the HTTP response', async () => {
  const response = await fetch(`${baseUrl}/api/v1/test-only/error`);
  assert.equal(response.status, 500);
  assert.deepEqual(await response.json(), {
    error: { statusCode: 500, message: 'Internal server error', path: '/api/v1/test-only/error' },
  });
});

test('Swagger UI and OpenAPI JSON expose the versioned health endpoints', async () => {
  const ui = await fetch(`${baseUrl}/docs`);
  assert.equal(ui.status, 200);
  assert.match(await ui.text(), /Swagger UI/);

  const json = await fetch(`${baseUrl}/docs-json`);
  assert.equal(json.status, 200);
  const spec = await json.json();
  assert.ok(spec.paths['/api/v1/health/live'].get.responses['200']);
  assert.ok(spec.paths['/api/v1/health/ready'].get.responses['503']);
});

test('access logs correlate with the response and metrics use the route template', async () => {
  const template = '/api/v1/test-only/lookup/:id';
  const privateValue = 'telemetry-private@eventra.test';
  const ids = [];
  for (const id of [privateValue, 'another-private-id']) {
    const response = await fetch(`${baseUrl}/api/v1/test-only/lookup/${id}?key=private-query`, {
      headers: {
        Origin: 'http://localhost:5173',
        Authorization: 'Bearer private-token',
        Cookie: 'session=private-cookie',
        'X-Request-Id': privateValue,
      },
    });
    assert.equal(response.status, 200);
    assert.match(response.headers.get('access-control-expose-headers'), /x-request-id/i);
    const requestId = response.headers.get('x-request-id');
    assert.match(requestId, /^[a-f0-9-]{36}$/);
    ids.push(requestId);
    await response.json();
  }
  assert.notEqual(ids[0], ids[1]);
  const requests = records.filter(({ requestId }) => ids.includes(requestId));
  assert.equal(requests.length, 2);
  assert.ok(requests.every(({ route, event }) => route === template && event === 'http_request'));
  const metrics = await app.get(ApiMetrics).registry.metrics();
  assert.ok(metrics.includes(`eventra_http_request_duration_seconds_count{method="GET",route="${template}",status_code="200"} 2`));
  for (const value of [privateValue, 'another-private-id', 'private-query', 'private-token', 'private-cookie']) {
    assert.ok(!JSON.stringify(records).includes(value));
    assert.ok(!metrics.includes(value));
  }
  assert.ok(ids.every((id) => !metrics.includes(id)));
});

test('a separate metrics listener rejects anonymous and invalid credentials', async (t) => {
  const token = 'a'.repeat(64);
  const server = await startMetricsServer(app.get(ApiMetrics).registry, '127.0.0.1', 0, token);
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const address = `http://127.0.0.1:${server.address().port}`;
  assert.equal((await fetch(`${address}/metrics`)).status, 401);
  assert.equal((await fetch(`${address}/metrics`, { headers: { Authorization: `Bearer ${'b'.repeat(64)}` } })).status, 401);
  assert.equal((await fetch(`${baseUrl}/metrics`)).status, 404);
  const response = await fetch(`${address}/metrics`, { headers: { Authorization: `Bearer ${token}` } });
  assert.equal(response.status, 200);
  assert.match(response.headers.get('content-type'), /text\/plain/);
  assert.match(await response.text(), /eventra_http_request_duration_seconds_count/);
});
