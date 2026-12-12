const assert = require('node:assert/strict');
const { createHmac, randomBytes, randomUUID } = require('node:crypto');
const { after, before, test } = require('node:test');
const { NestFactory } = require('@nestjs/core');
const { SchedulerRegistry } = require('@nestjs/schedule');
const { Pool } = require('pg');

const database = process.env.EVENTRA_TEST_DATABASE_URL;
assert.ok(database, 'Set EVENTRA_TEST_DATABASE_URL to the migrated and seeded test database');
const merchant = 'EVTTR001';
const secret = randomBytes(32).toString('hex');
Object.assign(process.env, {
  DATABASE_URL: database,
  REDIS_URL: process.env.REDIS_URL || 'redis://127.0.0.1:6380',
  AUTH_JWT_SECRET: randomBytes(32).toString('hex'),
  TICKET_QR_SECRET: randomBytes(32).toString('hex'),
  VNPAY_TMN_CODE: merchant,
  VNPAY_HASH_SECRET: secret,
  VNPAY_RETURN_URL: 'http://127.0.0.1:3000/api/v1/payments/vnpay/return',
});

const { AppModule } = require('../dist/app.module');
const { configureApp } = require('../dist/configure-app');
const { hashPassword } = require('../dist/modules/auth/auth-credentials');
const { BOOKING_EXPIRATION_JOB, BookingExpirationJob } = require('../dist/modules/bookings/booking-expiration.job');
const { TICKET_DELIVERY_JOB } = require('../dist/modules/tickets/ticket-delivery.job');
const pool = new Pool({ connectionString: database });
const password = 'eventra-payment-test-passphrase';
const checkout = (id) => `/bookings/${id}/payments/vnpay`;
let app, base, buyer, other, admin, organizerId, venueId, categoryId, expiration;
let transactionSequence = 100000;

function vnpTime(date = new Date()) {
  return new Date(Date.parse(date.toISOString()) + 7 * 3600_000).toISOString().slice(0, 19).replace(/[-:T]/g, '');
}

function canonical(fields) {
  const parameters = new URLSearchParams(fields);
  parameters.sort();
  return parameters.toString();
}

function digest(query) {
  return createHmac('sha512', secret).update(query).digest('hex');
}

function callback(payment, fields = {}) {
  const payload = {
    vnp_TmnCode: merchant,
    vnp_TxnRef: payment.merchantReference,
    vnp_Amount: (BigInt(payment.amount) * 100n).toString(),
    vnp_ResponseCode: '00',
    vnp_TransactionStatus: '00',
    vnp_TransactionNo: String(++transactionSequence),
    vnp_PayDate: vnpTime(),
    vnp_OrderInfo: 'Thanh toan Eventra: 17 gio',
    ...fields,
  };
  const query = canonical(payload);
  return `${query}&vnp_SecureHash=${digest(query)}`;
}

async function request(path, status, { method = 'GET', user, body, key } = {}) {
  const headers = {};
  if (body) headers['content-type'] = 'application/json';
  if (user) headers.authorization = `Bearer ${user.accessToken}`;
  if (key) headers['idempotency-key'] = key;
  const response = await fetch(`${base}${path}`, { method, headers, body: body && JSON.stringify(body), signal: AbortSignal.timeout(10_000) });
  const payload = await response.json();
  assert.equal(response.status, status, JSON.stringify(payload.error ?? {}));
  return payload;
}

async function ipn(query, code) {
  const result = await request(`/payments/vnpay/ipn?${query}`, 200);
  assert.deepEqual(Object.keys(result).sort(), ['Message', 'RspCode']);
  if (code) assert.equal(result.RspCode, code);
  return result.RspCode;
}

async function account(role, passwordHash) {
  const email = `${randomUUID()}@eventra.test`;
  const { rows: [user] } = await pool.query(
    'INSERT INTO users (email, password_hash, email_verified_at) VALUES ($1, $2, now()) RETURNING id', [email, passwordHash],
  );
  await pool.query('INSERT INTO user_roles (user_id, role_name) VALUES ($1, $2)', [user.id, role]);
  const { data } = await request('/auth/login', 200, { method: 'POST', body: { email, password } });
  return { id: user.id, accessToken: data.accessToken };
}

before(async () => {
  app = await NestFactory.create(AppModule, { logger: false, abortOnError: false });
  configureApp(app);
  await app.listen(0, '127.0.0.1');
  base = `${await app.getUrl()}/api/v1`;
  expiration = app.get(BookingExpirationJob);
  app.get(SchedulerRegistry).getCronJob(BOOKING_EXPIRATION_JOB).stop();
  app.get(SchedulerRegistry).getCronJob(TICKET_DELIVERY_JOB).stop();

  const hash = await hashPassword(password);
  buyer = await account('CUSTOMER', hash);
  other = await account('CUSTOMER', hash);
  admin = await account('ADMIN', hash);
  const { rows: [organizer] } = await pool.query(
    "INSERT INTO organizers (owner_id, name, slug) VALUES ($1, 'Payment test', $2) RETURNING id", [admin.id, randomUUID()],
  );
  organizerId = organizer.id;
  const { rows: [venue] } = await pool.query(
    "INSERT INTO venues (organizer_id, name, address) VALUES ($1, 'Test venue', 'Test address') RETURNING id", [organizerId],
  );
  venueId = venue.id;
  categoryId = (await pool.query("SELECT id FROM categories WHERE slug = 'music'")).rows[0].id;
});

after(async () => {
  try { await app?.close(); } finally { await pool.end(); }
});

async function fixture({ capacity = 4, prices = ['100000'] } = {}) {
  const { rows: [event] } = await pool.query(
    `INSERT INTO events (organizer_id, venue_id, category_id, title, slug, status, starts_at, ends_at)
     VALUES ($1, $2, $3, 'Payment event', $4, 'ON_SALE', now() + interval '4 hours', now() + interval '5 hours') RETURNING id`,
    [organizerId, venueId, categoryId, randomUUID()],
  );
  const ticketTypes = prices.map(() => randomUUID()).sort();
  for (const [index, id] of ticketTypes.entries()) {
    await pool.query(
      `INSERT INTO ticket_types (id, event_id, name, price, sale_starts_at, sale_ends_at)
       VALUES ($1, $2, $3, $4, now() - interval '1 hour', now() + interval '1 hour')`, [id, event.id, `Tier ${index}`, prices[index]],
    );
    await pool.query('INSERT INTO ticket_inventory (ticket_type_id, capacity) VALUES ($1, $2)', [id, capacity]);
  }
  const body = { eventId: event.id, items: ticketTypes.map((ticketTypeId) => ({ ticketTypeId, quantity: 1 })) };
  const { data: booking } = await request('/bookings', 201, { method: 'POST', user: buyer, key: randomUUID(), body });
  return { booking, ticketTypes, body };
}

async function start(id) {
  return (await request(checkout(id), 200, { method: 'POST', user: buyer })).data;
}

async function inventory(id) {
  return (await pool.query('SELECT reserved, sold FROM ticket_inventory WHERE ticket_type_id=$1', [id])).rows[0];
}

async function state(booking, payment) {
  const { rows: [row] } = await pool.query(
    `SELECT b.status AS booking_status, p.status AS payment_status, p.applied_at, p.provider_payment_id,
     (SELECT count(*)::int FROM outbox_events WHERE booking_id=b.id) AS outbox
     FROM bookings b JOIN payments p ON p.booking_id=b.id WHERE p.id=$1 AND b.id=$2`, [payment.paymentId, booking.id],
  );
  return row;
}

test('checkout reuses one signed Sandbox request based on the owned booking', async () => {
  const { booking } = await fixture();
  await request(checkout(booking.id), 404, { method: 'POST', user: other });
  await request(`/bookings/${booking.id}/payments`, 404, { user: other });
  const [left, right] = await Promise.all([start(booking.id), start(booking.id)]);
  assert.deepEqual(left, right);
  assert.equal((await pool.query('SELECT id FROM payments WHERE booking_id=$1', [booking.id])).rowCount, 1);

  const url = new URL(left.paymentUrl);
  const fields = Object.fromEntries(url.searchParams);
  const signature = fields.vnp_SecureHash;
  delete fields.vnp_SecureHash;
  assert.equal(url.origin + url.pathname, 'https://sandbox.vnpayment.vn/paymentv2/vpcpay.html');
  assert.equal(fields.vnp_TmnCode, merchant);
  assert.equal(fields.vnp_TxnRef, left.merchantReference);
  assert.equal(fields.vnp_Amount, (BigInt(booking.totalAmount) * 100n).toString());
  assert.equal(fields.vnp_ExpireDate, vnpTime(new Date(booking.expiresAt)));
  assert.equal(signature, digest(canonical(fields)));
  assert.equal((await request(`/bookings/${booking.id}/payments`, 200, { user: buyer })).data[0].status, 'PENDING');

  const free = await fixture({ prices: ['0'] });
  await request(checkout(free.booking.id), 400, { method: 'POST', user: buyer });
});

test('only a valid IPN confirms the booking and records one issuance event', async () => {
  const { booking, ticketTypes: [id] } = await fixture();
  const payment = await start(booking.id);
  const signed = callback(payment);

  const before = await request(`/payments/vnpay/return?${signed}`, 200);
  assert.equal(before.data.paymentStatus, 'PENDING');
  assert.equal(before.data.bookingStatus, 'PENDING_PAYMENT');
  const modified = signed.replace(/vnp_Amount=\d+/, 'vnp_Amount=9900000');
  await ipn(modified, '97');
  await ipn(`${signed}&vnp_Amount=10000000`, '97');
  await ipn(callback(payment, { vnp_TmnCode: 'OTHER001' }), '97');
  await ipn(callback(payment, { vnp_TxnRef: randomUUID().replaceAll('-', '') }), '01');
  await ipn(callback(payment, { vnp_Amount: '500000' }), '04');
  await ipn(callback(payment, { vnp_ResponseCode: '99', vnp_TransactionStatus: '01' }), '99');
  assert.equal((await state(booking, payment)).payment_status, 'PENDING');
  await request(`/payments/vnpay/return?${modified}`, 400);
  assert.equal((await state(booking, payment)).outbox, 0);

  assert.deepEqual((await Promise.all([ipn(signed), ipn(signed)])).sort(), ['00', '02']);
  const settled = await state(booking, payment);
  assert.equal(settled.booking_status, 'CONFIRMED');
  assert.equal(settled.payment_status, 'SUCCESS');
  assert.equal(settled.outbox, 1);
  assert.ok(settled.applied_at);
  assert.deepEqual(await inventory(id), { reserved: 0, sold: 1 });
  assert.equal((await request(`/payments/vnpay/return?${signed}`, 200)).data.paymentStatus, 'SUCCESS');
});

test('failed attempts can retry and a second captured payment queues one refund', async () => {
  const { booking, ticketTypes: [id] } = await fixture();
  const first = await start(booking.id);
  await ipn(callback(first, { vnp_ResponseCode: '24', vnp_TransactionStatus: '02', vnp_TransactionNo: '0' }), '00');
  assert.equal((await state(booking, first)).payment_status, 'FAILED');
  assert.deepEqual(await inventory(id), { reserved: 1, sold: 0 });
  const retry = await start(booking.id);
  assert.notEqual(first.merchantReference, retry.merchantReference);
  await ipn(callback(retry), '00');
  const captured = callback(first);
  await ipn(captured, '00');
  await ipn(captured, '02');
  const duplicate = await state(booking, first);
  assert.equal(duplicate.payment_status, 'LATE_SUCCESS');
  assert.equal(duplicate.applied_at, null);
  assert.equal(duplicate.outbox, 1);
  assert.deepEqual(await inventory(id), { reserved: 0, sold: 1 });
  await request('/admin/payments/refund-requests', 403, { user: buyer });
  const { data } = await request('/admin/payments/refund-requests', 200, { user: admin });
  const queued = data.items.filter((item) => item.paymentId === first.paymentId);
  assert.equal(queued.length, 1);
  assert.equal(queued[0].reason, 'DUPLICATE_PAYMENT');
  assert.equal(queued[0].amount, first.amount);
});

test('payment after expiration queues a refund while preserving the next buyer’s inventory', async () => {
  const { booking, body, ticketTypes: [id] } = await fixture({ capacity: 1 });
  const payment = await start(booking.id);
  await pool.query("UPDATE bookings SET created_at = now() - interval '20 minutes', expires_at = now() - interval '10 minutes' WHERE id=$1", [booking.id]);
  assert.equal(await expiration.run(), 1);
  await request('/bookings', 201, { method: 'POST', user: other, key: randomUUID(), body });

  const late = callback(payment);
  await ipn(late, '00');
  await ipn(late, '02');
  assert.deepEqual(await inventory(id), { reserved: 1, sold: 0 });
  const recorded = await state(booking, payment);
  assert.equal(recorded.booking_status, 'EXPIRED');
  assert.equal(recorded.payment_status, 'LATE_SUCCESS');
  assert.equal(recorded.outbox, 0);
  const { rows } = await pool.query('SELECT status, amount, reason FROM refund_requests WHERE payment_id=$1', [payment.paymentId]);
  assert.deepEqual(rows, [{ status: 'PENDING', amount: payment.amount, reason: 'LATE_PAYMENT' }]);
});

test('a delayed IPN expires an overdue hold even before the scheduler runs', async () => {
  const { booking, ticketTypes: [id] } = await fixture();
  const payment = await start(booking.id);
  const { rows: [aged] } = await pool.query(
    `UPDATE bookings SET created_at=now()-interval '11 minutes', expires_at=now()-interval '1 minute'
     WHERE id=$1 RETURNING expires_at`, [booking.id],
  );
  await pool.query("UPDATE payments SET created_at=now()-interval '2 minutes' WHERE id=$1", [payment.paymentId]);
  const beforeDeadline = new Date(aged.expires_at.getTime() - 30_000);
  await ipn(callback(payment, { vnp_PayDate: vnpTime(beforeDeadline) }), '00');
  const recorded = await state(booking, payment);
  assert.equal(recorded.booking_status, 'EXPIRED');
  assert.equal(recorded.payment_status, 'LATE_SUCCESS');
  assert.equal(recorded.outbox, 0);
  assert.deepEqual(await inventory(id), { reserved: 0, sold: 0 });
  assert.equal(await expiration.run(), 0);
});

test('IPN rolls back partial settlement and can be retried after inventory reconciliation', async () => {
  const { booking, ticketTypes: [first, second] } = await fixture({ prices: ['150000', '200000'] });
  const payment = await start(booking.id);
  const signed = callback(payment);
  await pool.query('UPDATE ticket_inventory SET reserved=0 WHERE ticket_type_id=$1', [second]);
  await ipn(signed, '99');
  assert.equal((await state(booking, payment)).booking_status, 'PENDING_PAYMENT');
  assert.equal((await state(booking, payment)).payment_status, 'PENDING');
  assert.equal((await state(booking, payment)).outbox, 0);
  assert.deepEqual(await inventory(first), { reserved: 1, sold: 0 });
  await pool.query('UPDATE ticket_inventory SET reserved=1 WHERE ticket_type_id=$1', [second]);
  await ipn(signed, '00');
  assert.deepEqual(await inventory(first), { reserved: 0, sold: 1 });
  assert.deepEqual(await inventory(second), { reserved: 0, sold: 1 });
  assert.equal((await state(booking, payment)).outbox, 1);
});

test('a suspected debit is recorded for admin review without confirming the booking', async () => {
  const { booking, ticketTypes: [id] } = await fixture();
  const payment = await start(booking.id);
  const review = callback(payment, { vnp_ResponseCode: '07', vnp_TransactionStatus: '07' });
  await ipn(review, '00');
  await ipn(review, '02');
  assert.equal((await state(booking, payment)).payment_status, 'REVIEW_REQUIRED');
  assert.equal((await state(booking, payment)).booking_status, 'PENDING_PAYMENT');
  assert.equal((await state(booking, payment)).outbox, 0);
  assert.deepEqual(await inventory(id), { reserved: 1, sold: 0 });
  await request(checkout(booking.id), 409, { method: 'POST', user: buyer });
  await request('/admin/payments/review', 403, { user: buyer });
  const { data } = await request('/admin/payments/review', 200, { user: admin });
  assert.ok(data.items.some((item) => item.id === payment.paymentId && item.responseCode === '07'));
});

test('IPN racing event cancellation records one refund with consistent booking and inventory state', async () => {
  const { booking, ticketTypes: [id] } = await fixture();
  const payment = await start(booking.id);
  await Promise.all([
    ipn(callback(payment), '00'),
    request(`/organizers/${organizerId}/events/${booking.eventId}/cancel`, 200, { user: admin, method: 'POST' }),
  ]);
  const result = await state(booking, payment);
  const confirmedBeforeCancellation = result.booking_status === 'REFUND_PENDING';
  assert.equal(result.booking_status, confirmedBeforeCancellation ? 'REFUND_PENDING' : 'CANCELLED');
  assert.equal(result.payment_status, confirmedBeforeCancellation ? 'REFUND_PENDING' : 'LATE_SUCCESS');
  assert.equal(result.outbox, confirmedBeforeCancellation ? 1 : 0);
  assert.deepEqual(await inventory(id), { reserved: 0, sold: confirmedBeforeCancellation ? 1 : 0 });
  const { rows } = await pool.query('SELECT reason FROM refund_requests WHERE payment_id=$1', [payment.paymentId]);
  assert.deepEqual(rows, [{ reason: confirmedBeforeCancellation ? 'EVENT_CANCELLED' : 'LATE_PAYMENT' }]);
});
