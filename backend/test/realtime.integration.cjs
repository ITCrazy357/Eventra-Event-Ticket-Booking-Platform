const assert = require('node:assert/strict');
const { randomBytes, randomUUID } = require('node:crypto');
const { once } = require('node:events');
const { after, before, test } = require('node:test');
const { setTimeout: delay } = require('node:timers/promises');
const { NestFactory } = require('@nestjs/core');
const { JwtService } = require('@nestjs/jwt');
const { Pool } = require('pg');
const { io } = require('socket.io-client');

const database = process.env.EVENTRA_TEST_DATABASE_URL;
assert.ok(database, 'Set EVENTRA_TEST_DATABASE_URL to the migrated and seeded test database');
const origin = 'http://127.0.0.1:5173';
Object.assign(process.env, {
  DATABASE_URL: database,
  REDIS_URL: process.env.REDIS_URL || 'redis://127.0.0.1:6380',
  CORS_ORIGINS: origin,
  AUTH_JWT_SECRET: randomBytes(32).toString('hex'),
  TICKET_QR_SECRET: randomBytes(32).toString('hex'),
});
const { AppModule } = require('../dist/app.module');
const { configureApp } = require('../dist/configure-app');
const { RealtimeService } = require('../dist/modules/realtime/realtime.service');
const pool = new Pool({ connectionString: database });
const apps = [];
const urls = [];
const sockets = [];
let organizerId, venueId, categoryId;

async function buyer() {
  const { rows: [row] } = await pool.query(`
    WITH account AS (
      INSERT INTO users (email, password_hash, email_verified_at)
      VALUES ($1, 'test-only', now()) RETURNING id
    )
    INSERT INTO refresh_tokens (user_id, token_hash, expires_at)
    SELECT id, $2, now() + interval '1 hour' FROM account RETURNING user_id, family_id
  `, [`${randomUUID()}@eventra.test`, randomUUID()]);
  const token = await apps[0].get(JwtService).signAsync({ sub: row.user_id, sid: row.family_id });
  return { id: row.user_id, token };
}

async function fixture() {
  const { rows: [event] } = await pool.query(`
    INSERT INTO events (organizer_id, venue_id, category_id, title, slug, status, starts_at, ends_at)
    VALUES ($1, $2, $3, 'Realtime test', $4, 'ON_SALE', now() + interval '4 hours', now() + interval '5 hours') RETURNING id
  `, [organizerId, venueId, categoryId, randomUUID()]);
  const { rows: [ticket] } = await pool.query(`
    INSERT INTO ticket_types (event_id, name, price, max_per_order, sale_starts_at, sale_ends_at)
    VALUES ($1, 'Standard', 100000, 1, now() - interval '1 hour', now() + interval '1 hour') RETURNING id
  `, [event.id]);
  await pool.query('INSERT INTO ticket_inventory (ticket_type_id, capacity) VALUES ($1, 20)', [ticket.id]);
  return { eventId: event.id, items: [{ ticketTypeId: ticket.id, quantity: 1 }] };
}

function request(url, path, { token, method = 'GET', body, key, ...headers } = {}) {
  if (token) headers.authorization = `Bearer ${token}`;
  if (body) headers['content-type'] = 'application/json';
  if (key) headers['idempotency-key'] = key;
  return fetch(`${url}/api/v1${path}`, {
    method, headers, body: JSON.stringify(body), signal: AbortSignal.timeout(8_000),
  });
}

function book(url, user, body, key = randomUUID()) {
  return request(url, '/bookings', { token: user.token, method: 'POST', body, key });
}

function connect(url, token, from = origin) {
  const socket = io(url, {
    transports: ['websocket'], auth: { token }, extraHeaders: { Origin: from },
    forceNew: true, reconnection: false, autoConnect: false,
  });
  sockets.push(socket);
  const result = Promise.race([
    once(socket, 'connect', { signal: AbortSignal.timeout(5_000) }).then(() => socket),
    once(socket, 'connect_error', { signal: AbortSignal.timeout(5_000) }).then(([error]) => { throw error; }),
  ]);
  socket.connect();
  return result;
}

before(async () => {
  for (let index = 0; index < 2; index++) {
    const app = await NestFactory.create(AppModule, { logger: false, abortOnError: false });
    apps.push(app);
    configureApp(app);
    await app.listen(0, '127.0.0.1');
    urls.push(await app.getUrl());
  }
  for (let attempt = 0; attempt < 60; attempt++) {
    if (apps.every((app) => {
      const realtime = app.get(RealtimeService);
      return realtime.listening && realtime.pub.status === 'ready' && realtime.sub.status === 'ready';
    })) break;
    await delay(100);
  }
  assert.ok(apps.every((app) => app.get(RealtimeService).listening));
  const owner = await buyer();
  const { rows: [organizer] } = await pool.query(
    "INSERT INTO organizers (owner_id, name, slug) VALUES ($1, 'Realtime owner', $2) RETURNING id", [owner.id, randomUUID()],
  );
  organizerId = organizer.id;
  const { rows: [venue] } = await pool.query(
    "INSERT INTO venues (organizer_id, name, address) VALUES ($1, 'Realtime venue', 'Test address') RETURNING id", [organizerId],
  );
  venueId = venue.id;
  categoryId = (await pool.query("SELECT id FROM categories WHERE slug='music'")).rows[0].id;
});

after(async () => {
  for (const socket of sockets) socket.close();
  try { await Promise.all(apps.map((app) => app.close())); } finally { await pool.end(); }
});

test('realtime requires auth and delivers committed booking changes only to owner across API instances', async () => {
  const owner = await buyer();
  const outsider = await buyer();
  const input = await fixture();
  await assert.rejects(connect(urls[0], 'invalid'), /UNAUTHORIZED/);
  await assert.rejects(connect(urls[0], owner.token, 'https://invalid.example'));
  const first = await connect(urls[0], owner.token);
  const second = await connect(urls[1], owner.token);
  const other = await connect(urls[1], outsider.token);
  const receivedByOther = [];
  other.on('booking.updated', (value) => receivedByOther.push(value));

  // Only the first instance can see booking NOTIFY in this test. The second needs the Redis adapter.
  const pg = apps[1].get(RealtimeService).pg;
  const [notify] = pg.listeners('notification');
  pg.removeListener('notification', notify);
  function forwarded(notification) {
    if (notification.channel !== 'eventra_booking_changed') notify(notification);
  }
  pg.on('notification', forwarded);
  try {
    const updates = [first, second].map((socket) => once(socket, 'booking.updated', { signal: AbortSignal.timeout(5_000) }));
    const created = await book(urls[1], owner, input);
    assert.equal(created.status, 201);
    const { id } = (await created.json()).data;
    for (const [update] of await Promise.all(updates)) assert.deepEqual(update, { bookingId: id, status: 'PENDING_PAYMENT' });

    const uncommitted = [];
    first.on('booking.updated', (message) => uncommitted.push(message));
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await client.query("UPDATE bookings SET status='CANCELLED' WHERE id=$1", [id]);
      await client.query('ROLLBACK');
    } finally {
      client.release();
    }
    await delay(200);
    assert.deepEqual(uncommitted, []);
    const next = once(second, 'booking.updated', { signal: AbortSignal.timeout(5_000) });
    assert.equal((await request(urls[0], `/bookings/${id}/cancel`, { token: owner.token, method: 'POST' })).status, 200);
    assert.deepEqual((await next)[0], { bookingId: id, status: 'CANCELLED' });
    assert.deepEqual(receivedByOther, []);
    const { rows: audit } = await pool.query(
      'SELECT action, metadata FROM audit_logs WHERE entity_type=$1 AND entity_id=$2 ORDER BY created_at, action', ['booking', id],
    );
    assert.deepEqual(audit, [
      { action: 'booking.created', metadata: { previousStatus: null, status: 'PENDING_PAYMENT' } },
      { action: 'booking.status_changed', metadata: { previousStatus: 'PENDING_PAYMENT', status: 'CANCELLED' } },
    ]);
    const disconnected = [first, second].map((socket) => once(socket, 'disconnect', { signal: AbortSignal.timeout(5_000) }));
    assert.equal((await request(urls[0], '/auth/logout', { token: owner.token, method: 'POST' })).status, 204);
    await Promise.all(disconnected);
    await assert.rejects(connect(urls[1], owner.token), /UNAUTHORIZED/);
  } finally {
    pg.removeListener('notification', forwarded);
    pg.on('notification', notify);
    first.close();
    second.close();
    other.close();
  }
});

test('concurrent active holds respect quota across instances and idempotent retries still replay', async () => {
  const owner = await buyer();
  const input = await fixture();
  const keys = Array.from({ length: 8 }, () => randomUUID());
  const responses = await Promise.all(keys.map((key, index) => book(urls[index % 2], owner, input, key)));
  assert.equal(responses.filter(({ status }) => status === 201).length, 3);
  const conflicts = responses.filter(({ status }) => status === 409);
  assert.equal(conflicts.length, 5);
  for (const conflict of conflicts) assert.equal((await conflict.json()).error.code, 'HOLD_LIMIT');
  const index = responses.findIndex(({ status }) => status === 201);
  const { id } = (await responses[index].json()).data;
  assert.equal((await book(urls[1], owner, input, keys[index])).status, 200);
  assert.equal((await request(urls[0], `/bookings/${id}/cancel`, { token: owner.token, method: 'POST' })).status, 200);
  assert.equal((await book(urls[1], owner, input)).status, 201);
  const { rows: [stock] } = await pool.query('SELECT reserved FROM ticket_inventory WHERE ticket_type_id=$1', [input.items[0].ticketTypeId]);
  assert.equal(stock.reserved, 3);
});

test('booking spam and socket reconnect spam are throttled, and CORS and Helmet are enforced', async () => {
  const owner = await buyer();
  const input = await fixture();
  const key = randomUUID();
  const response = await request(urls[0], '/bookings', {
    token: owner.token, method: 'POST', body: input, key, origin: 'https://invalid.example',
  });
  assert.equal(response.status, 403);
  assert.equal(response.headers.get('access-control-allow-origin'), null);
  const preflight = await request(urls[0], '/bookings', {
    method: 'OPTIONS', origin, 'access-control-request-method': 'POST',
    'access-control-request-headers': 'authorization,content-type,idempotency-key',
  });
  assert.equal(preflight.status, 204);
  assert.equal(preflight.headers.get('access-control-allow-origin'), origin);
  assert.equal(preflight.headers.get('x-content-type-options'), 'nosniff');
  assert.ok(preflight.headers.get('content-security-policy'));

  assert.equal((await book(urls[0], owner, input, key)).status, 201);
  for (let index = 1; index < 25; index++) assert.equal((await book(urls[0], owner, input, key)).status, 200);
  const blocked = await book(urls[0], owner, input, key);
  assert.equal(blocked.status, 429);
  assert.ok(blocked.headers.get('retry-after-user'));

  for (let index = 0; index < 8; index++) (await connect(urls[0], owner.token)).close();
  await assert.rejects(connect(urls[0], owner.token), /RATE_LIMITED/);
  let blockedByIp = false;
  for (let index = 0; index < 30; index++) {
    try {
      await connect(urls[0], 'invalid');
      assert.fail('Invalid token connected');
    } catch (error) {
      if (error.message !== 'UNAUTHORIZED') {
        assert.match(error.message, /websocket error/);
        blockedByIp = true;
        break;
      }
    }
  }
  assert.ok(blockedByIp);
});
