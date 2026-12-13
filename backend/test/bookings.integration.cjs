const assert = require('node:assert/strict');
const { randomBytes, randomUUID } = require('node:crypto');
const { setTimeout: delay } = require('node:timers/promises');
const { after, before, test } = require('node:test');
const { NestFactory } = require('@nestjs/core');
const { SchedulerRegistry } = require('@nestjs/schedule');
const { Pool } = require('pg');

const database = process.env.EVENTRA_TEST_DATABASE_URL;
assert.ok(database, 'Set EVENTRA_TEST_DATABASE_URL to the migrated and seeded test database');
Object.assign(process.env, {
  DATABASE_URL: database,
  REDIS_URL: process.env.REDIS_URL || 'redis://127.0.0.1:6380',
  AUTH_JWT_SECRET: randomBytes(32).toString('hex'),
  TICKET_QR_SECRET: randomBytes(32).toString('hex'),
});

const { AppModule } = require('../dist/app.module');
const { configureApp } = require('../dist/configure-app');
const { hashPassword } = require('../dist/modules/auth/auth-credentials');
const { BOOKING_EXPIRATION_JOB, BookingExpirationJob } = require('../dist/modules/bookings/booking-expiration.job');
const pool = new Pool({ connectionString: database });
const password = 'eventra-booking-test-passphrase';
let app, base, expiration, owner, other, organizer, organizerId, categoryId, venueId;

async function request(path, { method = 'GET', user, body, key } = {}) {
  const headers = {};
  if (body) headers['content-type'] = 'application/json';
  if (user) headers.authorization = `Bearer ${user.accessToken}`;
  if (key) headers['idempotency-key'] = key;
  return fetch(`${base}${path}`, { method, headers, body: body && JSON.stringify(body), signal: AbortSignal.timeout(10_000) });
}

async function expectResponse(responsePromise, status) {
  const response = await responsePromise;
  const payload = await response.json();
  assert.equal(response.status, status, JSON.stringify(payload.error ?? {}));
  return payload.data;
}

async function account(role, passwordHash) {
  const email = `${randomUUID()}@eventra.test`;
  const { rows: [user] } = await pool.query(
    'INSERT INTO users (email, password_hash, email_verified_at) VALUES ($1, $2, now()) RETURNING id', [email, passwordHash],
  );
  await pool.query('INSERT INTO user_roles (user_id, role_name) VALUES ($1, $2)', [user.id, role]);
  const tokens = await expectResponse(request('/auth/login', { method: 'POST', body: { email, password } }), 200);
  return { ...user, accessToken: tokens.accessToken };
}

before(async () => {
  app = await NestFactory.create(AppModule, { logger: false, abortOnError: false });
  configureApp(app);
  await app.listen(0, '127.0.0.1');
  base = `${await app.getUrl()}/api/v1`;
  expiration = app.get(BookingExpirationJob);
  app.get(SchedulerRegistry).getCronJob(BOOKING_EXPIRATION_JOB).stop();

  const hash = await hashPassword(password);
  owner = await account('CUSTOMER', hash);
  other = await account('CUSTOMER', hash);
  organizer = await account('ORGANIZER', hash);
  const { rows: [org] } = await pool.query(
    "INSERT INTO organizers (owner_id, name, slug) VALUES ($1, 'Booking test', $2) RETURNING id", [organizer.id, randomUUID()],
  );
  organizerId = org.id;
  const { rows: [venue] } = await pool.query(
    "INSERT INTO venues (organizer_id, name, address) VALUES ($1, 'Test venue', 'Test address') RETURNING id", [organizerId],
  );
  venueId = venue.id;
  categoryId = (await pool.query("SELECT id FROM categories WHERE slug = 'music'")).rows[0].id;
});

after(async () => {
  try { await app?.close(); } finally { await pool.end(); }
});

async function fixture(specs, status = 'ON_SALE') {
  const { rows: [event] } = await pool.query(
    `INSERT INTO events (organizer_id, venue_id, category_id, title, slug, status, starts_at, ends_at)
     VALUES ($1, $2, $3, 'Booking test', $4, $5, now() + interval '4 hours', now() + interval '5 hours') RETURNING id`,
    [organizerId, venueId, categoryId, randomUUID(), status],
  );
  const ids = specs.map(() => randomUUID()).sort();
  for (const [index, { price = '100000', capacity = 10, max = 4, sold = 0 }] of specs.entries()) {
    await pool.query(
      `INSERT INTO ticket_types (id, event_id, name, price, max_per_order, sale_starts_at, sale_ends_at)
       VALUES ($1, $2, $3, $4, $5, now() - interval '1 hour', now() + interval '1 hour')`,
      [ids[index], event.id, `Tier ${index}`, price, max],
    );
    await pool.query('INSERT INTO ticket_inventory (ticket_type_id, capacity, sold) VALUES ($1, $2, $3)', [ids[index], capacity, sold]);
  }
  return { eventId: event.id, ids };
}

function create(eventId, items, { user = owner, key = randomUUID() } = {}) {
  return request('/bookings', { method: 'POST', user, key, body: { eventId, items } });
}

function line(ticketTypeId, quantity = 1) {
  return { ticketTypeId, quantity };
}

async function stock(id) {
  return (await pool.query('SELECT capacity, reserved, sold FROM ticket_inventory WHERE ticket_type_id = $1', [id])).rows[0];
}

test('booking holds tickets for ten minutes and snapshots VND prices with idempotent retries', async () => {
  const price = '9007199254740993';
  const { eventId, ids: [first, second] } = await fixture([{ price }, { price: '40000' }]);
  const key = randomUUID();
  const items = [line(second), line(first, 2)];
  const responses = await Promise.all([create(eventId, items, { key }), create(eventId, [...items].reverse(), { key })]);
  assert.deepEqual(responses.map(({ status }) => status).sort(), [200, 201]);
  const [booking, replay] = await Promise.all(responses.map(async (response) => (await response.json()).data));
  assert.deepEqual(replay, booking);
  assert.equal(booking.status, 'PENDING_PAYMENT');
  assert.equal(Date.parse(booking.expiresAt) - Date.parse(booking.createdAt), 600_000);
  assert.equal(booking.totalAmount, (2n * BigInt(price) + 40_000n).toString());
  assert.equal(booking.items.find(({ ticketTypeId }) => ticketTypeId === first).unitPrice, price);
  assert.equal((await stock(first)).reserved, 2);
  assert.equal((await stock(second)).reserved, 1);

  await pool.query('UPDATE ticket_types SET price = 1 WHERE id = $1', [first]);
  assert.deepEqual(await expectResponse(create(eventId, items, { key }), 200), booking);
  await expectResponse(create(eventId, [line(second, 2)], { key }), 409);
  const otherBooking = await expectResponse(create(eventId, items, { key, user: other }), 201);
  assert.notEqual(otherBooking.id, booking.id);
  await expectResponse(request(`/bookings/${booking.id}`, { user: other }), 404);
  await expectResponse(request(`/bookings/${booking.id}/cancel`, { method: 'POST', user: other }), 404);
  await expectResponse(request('/bookings'), 401);
  const history = await expectResponse(request('/bookings?status=PENDING_PAYMENT&limit=1', { user: owner }), 200);
  assert.equal(history.total, 1);
  assert.equal(history.items[0].id, booking.id);
  assert.deepEqual((await expectResponse(request('/bookings?page=2&limit=1', { user: owner }), 200)).items, []);
});

test('invalid inputs and a failed second reservation leave every inventory row unchanged', async () => {
  const { eventId, ids: [available, scarce] } = await fixture([{ capacity: 5 }, { capacity: 2, sold: 2 }]);
  const foreign = await fixture([{}]);
  await expectResponse(create(eventId, [line(available)], { key: '' }), 400);
  await expectResponse(create(eventId, [[]]), 400);
  await expectResponse(create(eventId, [line(available), line(available.toUpperCase())]), 400);
  await expectResponse(create(eventId, [{ ...line(available), price: '1' }]), 400);
  await expectResponse(create(eventId, [line(available, 5)]), 400);
  await expectResponse(create(eventId, [line(available), line(foreign.ids[0])]), 400);
  await expectResponse(create(eventId, [line(available), line(scarce)]), 409);
  assert.deepEqual(await stock(available), { capacity: 5, reserved: 0, sold: 0 });
  assert.deepEqual(await stock(scarce), { capacity: 2, reserved: 0, sold: 2 });
  assert.equal((await pool.query('SELECT id FROM bookings WHERE event_id = $1', [eventId])).rowCount, 0);
});

test('concurrent bookings stop at available inventory', async () => {
  const { eventId, ids: [id] } = await fixture([{ capacity: 3, sold: 1 }]);
  const responses = await Promise.all(Array.from({ length: 6 }, (_, index) => create(eventId, [line(id)], { user: index % 2 ? owner : other })));
  assert.deepEqual(responses.map(({ status }) => status).sort(), [201, 201, 409, 409, 409, 409]);
  for (const response of responses.filter(({ status }) => status === 409)) {
    assert.equal((await response.json()).error.code, 'SOLD_OUT');
  }
  assert.deepEqual(await stock(id), { capacity: 3, reserved: 2, sold: 1 });
});

test('a sale closing while a request waits on inventory prevents the booking', async () => {
  const { eventId, ids: [id] } = await fixture([{}]);
  const published = await fixture([{}], 'PUBLISHED');
  await expectResponse(create(published.eventId, [line(published.ids[0])]), 409);
  const locker = await pool.connect();
  let waiting;
  try {
    await locker.query('BEGIN');
    await locker.query('SELECT ticket_type_id FROM ticket_inventory WHERE ticket_type_id = $1 FOR UPDATE', [id]);
    await pool.query("UPDATE ticket_types SET sale_ends_at = clock_timestamp() + interval '1500 milliseconds' WHERE id = $1", [id]);
    waiting = create(eventId, [line(id)]);
    const { rows: [blocked] } = await (async () => {
      for (let attempt = 0; attempt < 50; attempt++) {
        const result = await pool.query(`SELECT 1 FROM pg_stat_activity
          WHERE datname = current_database() AND wait_event_type = 'Lock' AND query LIKE '%UPDATE ticket_inventory%'`);
        if (result.rowCount) return result;
        await delay(20);
      }
      return { rows: [] };
    })();
    assert.ok(blocked, 'The booking must be waiting for the inventory lock');
    await pool.query('SELECT pg_sleep_until(sale_ends_at) FROM ticket_types WHERE id = $1', [id]);
  } finally {
    try { await locker.query('ROLLBACK'); } finally { locker.release(); }
  }
  await expectResponse(waiting, 409);
  assert.equal((await stock(id)).reserved, 0);
  assert.equal((await pool.query('SELECT id FROM bookings WHERE event_id = $1', [eventId])).rowCount, 0);
});

test('cancellation and repeated or overlapping expiration release each hold once', async () => {
  const { eventId, ids: [id] } = await fixture([{}]);
  const liveKey = randomUUID();
  const live = await expectResponse(create(eventId, [line(id, 2)], { key: liveKey }), 201);
  const soon = await expectResponse(create(eventId, [line(id, 3)]), 201);
  const due = await expectResponse(create(eventId, [line(id, 1)], { user: other }), 201);
  await pool.query(
    `UPDATE bookings SET created_at = now() - interval '20 minutes', expires_at = now() - interval '10 minutes'
     WHERE id = ANY($1::uuid[])`, [[soon.id, due.id]],
  );
  const [, , cancelledDue] = await Promise.all([
    expiration.run(), expiration.run(), expectResponse(request(`/bookings/${soon.id}/cancel`, { method: 'POST', user: owner }), 200),
  ]);
  assert.equal(cancelledDue.status, 'EXPIRED');
  assert.equal((await expectResponse(request(`/bookings/${due.id}`, { user: other }), 200)).status, 'EXPIRED');
  assert.equal((await stock(id)).reserved, 2);
  assert.equal(await expiration.run(), 0);
  const cancel = () => expectResponse(request(`/bookings/${live.id}/cancel`, { method: 'POST', user: owner }), 200);
  const results = await Promise.all([cancel(), cancel()]);
  assert.deepEqual(results.map(({ status }) => status), ['CANCELLED', 'CANCELLED']);
  assert.equal((await expectResponse(create(eventId, [line(id, 2)], { key: liveKey }), 200)).status, 'CANCELLED');
  assert.equal((await stock(id)).reserved, 0);
});

test('event cancellation racing a booking leaves no pending hold', async () => {
  const { eventId, ids: [id] } = await fixture([{}]);
  const [booking, event] = await Promise.all([
    create(eventId, [line(id)]),
    expectResponse(request(`/organizers/${organizerId}/events/${eventId}/cancel`, { method: 'POST', user: organizer }), 200),
  ]);
  assert.ok([201, 409].includes(booking.status));
  assert.equal(event.event.status, 'CANCELLED');
  assert.equal((await stock(id)).reserved, 0);
  assert.equal((await pool.query("SELECT id FROM bookings WHERE event_id = $1 AND status = 'PENDING_PAYMENT'", [eventId])).rowCount, 0);
});
