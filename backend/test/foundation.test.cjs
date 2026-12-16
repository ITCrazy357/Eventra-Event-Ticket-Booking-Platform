const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const { after, before, test } = require('node:test');
const { Body, Controller, Get, Module, Post } = require('@nestjs/common');
const { Test } = require('@nestjs/testing');
const { IsString } = require('class-validator');

const testEnvironment = {
  HOST: '127.0.0.1',
  PORT: '3000',
  DATABASE_URL: 'postgresql://test:test@127.0.0.1:5433/eventra',
  REDIS_URL: 'redis://127.0.0.1:6380',
  AUTH_JWT_SECRET: 'test-only-eventra-foundation-secret',
  TICKET_QR_SECRET: 'a'.repeat(64),
};

Object.assign(process.env, testEnvironment);

const { AppModule } = require('../dist/app.module');
const { configureApp } = require('../dist/configure-app');
const { validateEnvironment } = require('../dist/config/environment');
const { DependencyHealthService } = require('../dist/modules/health/dependency-health.service');

class ValidationDto {}
IsString()(ValidationDto.prototype, 'name');

class TestController {
  validate(body) {
    return body;
  }

  unexpectedError() {
    throw new Error('private diagnostic');
  }
}

Controller('test-only')(TestController);
Post()(TestController.prototype, 'validate', Object.getOwnPropertyDescriptor(TestController.prototype, 'validate'));
Body()(TestController.prototype, 'validate', 0);
Reflect.defineMetadata('design:paramtypes', [ValidationDto], TestController.prototype, 'validate');
Get('error')(TestController.prototype, 'unexpectedError', Object.getOwnPropertyDescriptor(TestController.prototype, 'unexpectedError'));

class TestModule {}
Module({ imports: [AppModule], controllers: [TestController] })(TestModule);

let app;
let baseUrl;
let checks = { postgres: 'up', redis: 'up' };

before(async () => {
  const module = await Test.createTestingModule({ imports: [TestModule] })
    .overrideProvider(DependencyHealthService)
    .useValue({ check: async () => checks })
    .compile();

  app = module.createNestApplication({ logger: false });
  configureApp(app);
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
