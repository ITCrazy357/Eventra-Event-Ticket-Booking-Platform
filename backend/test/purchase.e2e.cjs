const assert = require('node:assert/strict');
const { createHmac, randomBytes, randomUUID } = require('node:crypto');
const { after, before, test } = require('node:test');
const { NestFactory } = require('@nestjs/core');
const { Pool } = require('pg');
const request = require('supertest');

const database = process.env.EVENTRA_TEST_DATABASE_URL;
assert.ok(database && new URL(database).pathname.endsWith('_test'), 'Use a disposable test database');
const merchant = 'EVTTR001';
const secret = randomBytes(32).toString('hex');
Object.assign(process.env, {
  DATABASE_URL: database,
  AUTH_JWT_SECRET: randomBytes(32).toString('hex'),
  TICKET_QR_SECRET: randomBytes(32).toString('hex'),
  VNPAY_TMN_CODE: merchant,
  VNPAY_HASH_SECRET: secret,
  VNPAY_RETURN_URL: 'http://127.0.0.1:3000/api/v1/payments/vnpay/return',
});

const { AppModule } = require('../dist/app.module');
const { configureApp } = require('../dist/configure-app');
const { ApiMetrics } = require('../dist/observability/api-metrics');
const { hashPassword } = require('../dist/modules/auth/auth-credentials');
const api = '/api/v1';
const pool = new Pool({ connectionString: database });
let app;
let http;

before(async () => {
  app = await NestFactory.create(AppModule, { logger: false, abortOnError: false });
  configureApp(app);
  await app.listen(0, '127.0.0.1');
  http = request(app.getHttpServer());
}, { timeout: 15_000 });

after(async () => {
  try { await app?.close(); } finally { await pool.end(); }
}, { timeout: 15_000 });

async function fixture() {
  const slug = randomUUID();
  const email = `${slug}@eventra.test`;
  const password = randomBytes(24).toString('hex');
  const passwordHash = await hashPassword(password);
  const { rows: [ticket] } = await pool.query(`
    WITH buyer AS (
      INSERT INTO users (email, password_hash, email_verified_at)
      VALUES ($1, $2, now()) RETURNING id
    ), roles AS (
      INSERT INTO user_roles (user_id, role_name) SELECT id, 'CUSTOMER' FROM buyer
    ), organizer AS (
      INSERT INTO organizers (owner_id, name, slug)
      SELECT id, 'E2E organizer', $3 FROM buyer RETURNING id
    ), venue AS (
      INSERT INTO venues (organizer_id, name, address)
      SELECT id, 'E2E venue', 'Test address' FROM organizer RETURNING id, organizer_id
    ), event AS (
      INSERT INTO events (organizer_id, venue_id, category_id, title, slug, status, starts_at, ends_at)
      SELECT venue.organizer_id, venue.id, categories.id, 'E2E event', $3, 'ON_SALE',
             now() + interval '2 hours', now() + interval '3 hours'
      FROM venue CROSS JOIN categories WHERE categories.slug = 'music' RETURNING id
    ), ticket_type AS (
      INSERT INTO ticket_types (event_id, name, price, max_per_order, sale_starts_at, sale_ends_at)
      SELECT id, 'Standard', 150000, 1, now() - interval '1 hour', now() + interval '1 hour' FROM event
      RETURNING id, event_id
    ), inventory AS (
      INSERT INTO ticket_inventory (ticket_type_id, capacity) SELECT id, 1 FROM ticket_type
    )
    SELECT id, event_id FROM ticket_type
  `, [email, passwordHash, slug]);
  assert.ok(ticket, 'Seed the database before the purchase E2E test');
  const login = await http.post(`${api}/auth/login`).send({ email, password }).expect(200);
  return {
    auth: `Bearer ${login.body.data.accessToken}`,
    slug,
    body: { eventId: ticket.event_id, items: [{ ticketTypeId: ticket.id, quantity: 1 }] },
  };
}

function ipnQuery(reference, amount, transaction) {
  const paidAt = new Date(Date.now() + 7 * 3_600_000).toISOString().slice(0, 19).replace(/[-:T]/g, '');
  const query = new URLSearchParams({
    vnp_TmnCode: merchant,
    vnp_TxnRef: reference,
    vnp_Amount: amount,
    vnp_ResponseCode: '00',
    vnp_TransactionStatus: '00',
    vnp_TransactionNo: transaction,
    vnp_PayDate: paidAt,
  });
  query.sort();
  const signature = createHmac('sha512', secret).update(query.toString()).digest('hex');
  return `${query}&vnp_SecureHash=${signature}`;
}

test('one available ticket is held and sold exactly once after a valid payment callback', { timeout: 15_000 }, async () => {
  const { auth, body, slug } = await fixture();
  const key = randomUUID();
  const buy = (requestKey) => http.post(`${api}/bookings`).set('Authorization', auth)
    .set('Idempotency-Key', requestKey).send(body);
  await http.post(`${api}/bookings`).set('Idempotency-Key', key).send(body).expect(401);
  const held = await buy(key).expect(201);
  const booking = held.body.data;
  assert.equal(booking.status, 'PENDING_PAYMENT');
  assert.equal(booking.totalAmount, '150000');
  assert.equal((await buy(key).expect(200)).body.data.id, booking.id);
  assert.equal((await buy(randomUUID()).expect(409)).body.error.code, 'SOLD_OUT');
  const payment = (await http.post(`${api}/bookings/${booking.id}/payments/vnpay`)
    .set('Authorization', auth).expect(200)).body.data;
  const transaction = `8${Date.now()}`;
  const callback = (query) => http.get(`${api}/payments/vnpay/ipn?${query}`).expect(200);
  assert.equal((await callback(ipnQuery(payment.merchantReference, '10000000', transaction))).body.RspCode, '04');

  const status = async () => (await http.get(`${api}/bookings/${booking.id}`)
    .set('Authorization', auth).expect(200)).body.data.status;
  assert.equal(await status(), 'PENDING_PAYMENT');
  const valid = ipnQuery(payment.merchantReference, '15000000', transaction);
  const receipts = await Promise.all([callback(valid), callback(valid)]);
  assert.deepEqual(receipts.map(({ body }) => body.RspCode).sort(), ['00', '02']);
  assert.equal(await status(), 'CONFIRMED');
  const detail = (await http.get(`${api}/events/${slug}`).expect(200)).body.data;
  assert.equal(detail.ticketTypes[0].available, 0);
  assert.equal(detail.ticketTypes[0].canBook, false);
  const { rows: [state] } = await pool.query(`
    SELECT reserved, sold,
           (SELECT count(*)::int FROM payments WHERE booking_id=$2 AND applied_at IS NOT NULL) AS applied,
           (SELECT count(*)::int FROM outbox_events WHERE booking_id=$2 AND type='BOOKING_CONFIRMED') AS pending_issuance
    FROM ticket_inventory WHERE ticket_type_id=$1
  `, [body.items[0].ticketTypeId, booking.id]);
  assert.deepEqual(state, { reserved: 0, sold: 1, applied: 1, pending_issuance: 1 });
  const metrics = await app.get(ApiMetrics).registry.metrics();
  for (const outcome of ['held', 'replayed', 'sold_out']) {
    assert.ok(metrics.includes(`eventra_booking_attempts_total{outcome="${outcome}"} 1`));
  }
  assert.ok(!metrics.includes(booking.id));
  assert.ok(!metrics.includes(payment.merchantReference));
});
