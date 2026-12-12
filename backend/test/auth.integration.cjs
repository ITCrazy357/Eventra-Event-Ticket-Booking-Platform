const assert = require('node:assert/strict');
const { createHash, randomBytes, randomUUID } = require('node:crypto');
const { setTimeout: delay } = require('node:timers/promises');
const { after, before, test } = require('node:test');
const { NestFactory } = require('@nestjs/core');
const { JwtService } = require('@nestjs/jwt');
const { Pool } = require('pg');

const connectionString = process.env.EVENTRA_TEST_DATABASE_URL;
assert.ok(connectionString, 'Set EVENTRA_TEST_DATABASE_URL to a migrated and seeded test database');

Object.assign(process.env, {
  DATABASE_URL: connectionString,
  REDIS_URL: process.env.REDIS_URL || 'redis://127.0.0.1:6380',
  AUTH_JWT_SECRET: randomBytes(32).toString('hex'),
  TICKET_QR_SECRET: randomBytes(32).toString('hex'),
  SMTP_HOST: '127.0.0.1',
  SMTP_PORT: process.env.EVENTRA_TEST_SMTP_PORT || '1026',
  SMTP_FROM: 'no-reply@eventra.test',
  SMTP_SECURE: 'false',
  SMTP_USER: '',
  SMTP_PASSWORD: '',
});

const { AppModule } = require('../dist/app.module');
const { configureApp } = require('../dist/configure-app');
const { hashPassword } = require('../dist/modules/auth/auth-credentials');
const pool = new Pool({ connectionString });
const inbox = `http://127.0.0.1:${process.env.EVENTRA_TEST_MAILPIT_PORT || '8026'}`;
const email = `${randomUUID()}@eventra.test`;
const password = 'a-local-test-passphrase';
const replacementPassword = 'a-different-test-passphrase';
let app;
let baseUrl;

before(async () => {
  app = await NestFactory.create(AppModule, { logger: false, abortOnError: false });
  configureApp(app);
  await app.listen(0, '127.0.0.1');
  baseUrl = `${await app.getUrl()}/api/v1`;
});

after(async () => {
  try {
    await app?.close();
  } finally {
    await pool.end();
  }
});

async function request(path, status, { body, accessToken, method = 'GET' } = {}) {
  const headers = {};
  if (body) headers['content-type'] = 'application/json';
  if (accessToken) headers.authorization = `Bearer ${accessToken}`;
  const response = await fetch(`${baseUrl}${path}`, {
    method, headers, body: body && JSON.stringify(body), signal: AbortSignal.timeout(5_000),
  });
  if (status !== undefined) assert.equal(response.status, status, `${method} ${path}`);
  return response;
}

function post(path, status, body, accessToken) {
  return request(`/auth/${path}`, status, { method: 'POST', body, accessToken });
}

async function login(account = email, credential = password) {
  const response = await post('login', 200, { email: account, password: credential });
  assert.equal(response.headers.get('cache-control'), 'no-store');
  return (await response.json()).data;
}

async function findCode(subject, previousId) {
  for (let attempt = 0; attempt < 30; attempt++) {
    const response = await fetch(`${inbox}/api/v1/messages`, { signal: AbortSignal.timeout(3_000) });
    assert.equal(response.status, 200);
    const { messages } = await response.json();
    const message = messages.find(({ ID, Subject, To }) =>
      ID !== previousId && Subject === subject && To.some(({ Address }) => Address === email),
    );
    if (message) {
      const details = await fetch(`${inbox}/api/v1/message/${message.ID}`, { signal: AbortSignal.timeout(3_000) });
      assert.equal(details.status, 200);
      const { Text } = await details.json();
      const match = /^Code: ([A-Za-z0-9_-]{43})\r?$/m.exec(Text);
      assert.ok(match, 'Mailpit message contains a single-use code');
      return { token: match[1], id: message.ID };
    }
    await delay(150);
  }
  assert.fail('The expected Eventra message did not arrive in Mailpit');
}

test('registration creates a CUSTOMER and verification accepts only the newest code once', async () => {
  const response = await post('register', 202, { email: ` ${email.toUpperCase()} `, password });
  const acknowledgment = await response.json();
  const duplicate = await post('register', 202, { email, password });
  assert.deepEqual(await duplicate.json(), acknowledgment);
  await post('login', 401, { email, password });

  const code = await findCode('Eventra email verification');
  const { rows: [user] } = await pool.query(
    'SELECT u.password_hash, u.email_verified_at, r.role_name FROM users u JOIN user_roles r ON r.user_id = u.id WHERE u.email = $1',
    [email],
  );
  assert.match(user.password_hash, /^\$argon2id\$/);
  assert.equal(user.role_name, 'CUSTOMER');
  assert.equal(user.email_verified_at, null);
  const hash = createHash('sha256').update(code.token).digest('hex');
  assert.equal((await pool.query('SELECT 1 FROM verification_tokens WHERE token_hash = $1', [hash])).rowCount, 1);

  await post('resend-verification', 202, { email });
  const latest = await findCode('Eventra email verification', code.id);
  await post('verify-email', 401, { token: code.token });
  await post('verify-email', 204, { token: latest.token });
  await post('verify-email', 401, { token: latest.token });
});

test('missing and expired JWTs and expired refresh tokens receive 401', async () => {
  await request('/auth/me', 401);
  const tokens = await login();
  const jwt = app.get(JwtService);
  const { sub, sid } = jwt.decode(tokens.accessToken);
  const current = await request('/auth/me', 200, { accessToken: tokens.accessToken });
  assert.deepEqual((await current.json()).data.roles, ['CUSTOMER']);
  await request('/auth/me', 401, { accessToken: jwt.sign({ sub, sid }, { expiresIn: -10 }) });

  await pool.query(
    `UPDATE refresh_tokens SET created_at = now() - interval '2 days', expires_at = now() - interval '1 day'
     WHERE family_id = $1`,
    [sid],
  );
  await post('refresh', 401, { refreshToken: tokens.refreshToken });
});

test('rotation replaces a token and logout revokes its session', async () => {
  const original = await login();
  const response = await post('refresh', 200, { refreshToken: original.refreshToken });
  assert.equal(response.headers.get('cache-control'), 'no-store');
  const next = (await response.json()).data;
  assert.notEqual(next.refreshToken, original.refreshToken);
  await request('/auth/me', 200, { accessToken: next.accessToken });
  await post('logout', 204, undefined, next.accessToken);
  await request('/auth/me', 401, { accessToken: next.accessToken });
  await post('refresh', 401, { refreshToken: next.refreshToken });
});

test('concurrent refresh of the same token produces one rotation and revokes the replayed family', async () => {
  const { refreshToken } = await login();
  const responses = await Promise.all([post('refresh', undefined, { refreshToken }), post('refresh', undefined, { refreshToken })]);
  assert.deepEqual(responses.map(({ status }) => status).sort(), [200, 401]);
  const next = (await responses.find(({ ok }) => ok).json()).data;
  await request('/auth/me', 401, { accessToken: next.accessToken });
  await post('refresh', 401, { refreshToken: next.refreshToken });
});

test('password reset sends an email and revokes the account sessions', async () => {
  const old = await login();
  const otherDevice = await login();
  const known = await post('forgot-password', 202, { email });
  const unknown = await post('forgot-password', 202, { email: `${randomUUID()}@eventra.test` });
  assert.deepEqual(await known.json(), await unknown.json());

  const { token } = await findCode('Eventra password reset');
  await post('verify-email', 401, { token });
  await post('reset-password', 204, { token, password: replacementPassword });
  await post('reset-password', 401, { token, password: replacementPassword });
  await request('/auth/me', 401, { accessToken: old.accessToken });
  await request('/auth/me', 401, { accessToken: otherDevice.accessToken });
  await post('login', 401, { email, password });
  await login(email, replacementPassword);
});

test('organizer roles and ownership apply to the requested organizer', async () => {
  const passwordHash = await hashPassword(password);
  const users = {};
  for (const role of ['ORGANIZER', 'STAFF', 'ADMIN']) {
    const address = `${randomUUID()}@eventra.test`;
    const { rows: [user] } = await pool.query(
      'INSERT INTO users (email, password_hash, email_verified_at) VALUES ($1, $2, now()) RETURNING id, email',
      [address, passwordHash],
    );
    await pool.query('INSERT INTO user_roles (user_id, role_name) VALUES ($1, $2)', [user.id, role]);
    users[role] = { ...user, ...(await login(user.email)) };
  }

  const { rows: [owned, other] } = await pool.query(
    `INSERT INTO organizers (owner_id, name, slug) VALUES ($1, 'Owned organizer', $2), ($3, 'Other organizer', $4)
     RETURNING id, name, slug`,
    [users.ORGANIZER.id, randomUUID(), users.ADMIN.id, randomUUID()],
  );
  await pool.query("INSERT INTO organizer_members (organizer_id, user_id, role) VALUES ($1, $2, 'STAFF')", [owned.id, users.STAFF.id]);

  const customer = await login(email, replacementPassword);
  await request(`/organizers/${owned.id}`, 401);
  await request(`/organizers/${owned.id}`, 403, customer);
  const ownerResponse = await request(`/organizers/${owned.id}`, 200, users.ORGANIZER);
  assert.deepEqual((await ownerResponse.json()).data, owned);
  await request(`/organizers/${other.id}`, 403, users.ORGANIZER);
  await request(`/organizers/${owned.id}`, 200, users.STAFF);
  await request(`/organizers/${other.id}`, 403, users.STAFF);
  await request(`/organizers/${other.id}`, 200, users.ADMIN);
  await request(`/organizers/${owned.id}`, 200, users.ADMIN);

  await pool.query('DELETE FROM user_roles WHERE user_id = $1', [users.ORGANIZER.id]);
  await request(`/organizers/${owned.id}`, 403, users.ORGANIZER);
  await pool.query("UPDATE users SET status = 'BLOCKED' WHERE id = $1", [users.STAFF.id]);
  await request('/auth/me', 401, users.STAFF);
});

test('repeated email requests get rate limited', async () => {
  const body = { email: `${randomUUID()}@eventra.test` };
  for (let attempt = 0; attempt < 4; attempt++) await post('resend-verification', 202, body);
  await post('resend-verification', 429, body);
});
