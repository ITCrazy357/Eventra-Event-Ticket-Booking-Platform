const assert = require('node:assert/strict');
const { createHash, createHmac, randomBytes, randomUUID } = require('node:crypto');
const { setTimeout: delay } = require('node:timers/promises');
const { after, before, test } = require('node:test');
const { NestFactory } = require('@nestjs/core');
const { SchedulerRegistry } = require('@nestjs/schedule');
const { Pool } = require('pg');
const QRCode = require('qrcode');

const database = process.env.EVENTRA_TEST_DATABASE_URL;
assert.ok(database, 'Set EVENTRA_TEST_DATABASE_URL to the migrated and seeded test database');
const merchant = 'EVTTR001';
const paymentSecret = randomBytes(32).toString('hex');
const ticketSecret = randomBytes(32);
Object.assign(process.env, {
  DATABASE_URL: database,
  REDIS_URL: process.env.REDIS_URL || 'redis://127.0.0.1:6380',
  AUTH_JWT_SECRET: randomBytes(32).toString('hex'),
  TICKET_QR_SECRET: ticketSecret.toString('hex'),
  VNPAY_TMN_CODE: merchant,
  VNPAY_HASH_SECRET: paymentSecret,
  VNPAY_RETURN_URL: 'http://127.0.0.1:3000/api/v1/payments/vnpay/return',
  SMTP_HOST: '127.0.0.1',
  SMTP_PORT: process.env.EVENTRA_TEST_SMTP_PORT || '1026',
  SMTP_FROM: 'no-reply@eventra.test',
  SMTP_SECURE: 'false',
  SMTP_USER: '',
  SMTP_PASSWORD: '',
});

const { AppModule } = require('../dist/app.module');
const { configureApp } = require('../dist/configure-app');
const { MailService } = require('../dist/mail/mail.service');
const { hashPassword } = require('../dist/modules/auth/auth-credentials');
const { TicketDeliveryJob, TICKET_DELIVERY_JOB } = require('../dist/modules/tickets/ticket-delivery.job');
const pool = new Pool({ connectionString: database });
const inbox = `http://127.0.0.1:${process.env.EVENTRA_TEST_MAILPIT_PORT || '8026'}`;
const password = 'eventra-ticket-test-passphrase';
const pngSignature = Buffer.from('89504e470d0a1a0a', 'hex');
let app, base, delivery, cron, buyer, outsider, owner, staff, unassigned, externalStaff, organizerId, venueId, categoryId;
let transactionSequence = Number(`7${Date.now()}`);

async function request(path, { method = 'GET', user, body, key } = {}) {
  const headers = {};
  if (body) headers['content-type'] = 'application/json';
  if (user) headers.authorization = `Bearer ${user.accessToken}`;
  if (key) headers['idempotency-key'] = key;
  return fetch(`${base}${path}`, { method, headers, body: body && JSON.stringify(body), signal: AbortSignal.timeout(10_000) });
}

async function expectResponse(responsePromise, status) {
  const response = await responsePromise;
  assert.equal(response.status, status, response.status === status ? undefined : await response.text());
  if (status === 204) return;
  return response.json();
}

async function account(role, passwordHash) {
  const email = `${randomUUID()}@eventra.test`;
  const { rows: [user] } = await pool.query(
    'INSERT INTO users (email, password_hash, email_verified_at) VALUES ($1, $2, now()) RETURNING id', [email, passwordHash],
  );
  await pool.query('INSERT INTO user_roles (user_id, role_name) VALUES ($1, $2)', [user.id, role]);
  const { data } = await expectResponse(request('/auth/login', { method: 'POST', body: { email, password } }), 200);
  return { id: user.id, email, accessToken: data.accessToken };
}

before(async () => {
  app = await NestFactory.create(AppModule, { logger: false, abortOnError: false });
  configureApp(app);
  await app.listen(0, '127.0.0.1');
  base = `${await app.getUrl()}/api/v1`;
  delivery = app.get(TicketDeliveryJob);
  cron = app.get(SchedulerRegistry).getCronJob(TICKET_DELIVERY_JOB);
  cron.stop();

  const hash = await hashPassword(password);
  buyer = await account('CUSTOMER', hash);
  outsider = await account('ORGANIZER', hash);
  owner = await account('ORGANIZER', hash);
  staff = await account('STAFF', hash);
  unassigned = await account('STAFF', hash);
  externalStaff = await account('STAFF', hash);
  const { rows: [organizer] } = await pool.query(
    "INSERT INTO organizers (owner_id, name, slug) VALUES ($1, 'Ticket test', $2) RETURNING id", [owner.id, randomUUID()],
  );
  organizerId = organizer.id;
  const { rows: [venue] } = await pool.query(
    "INSERT INTO venues (organizer_id, name, address) VALUES ($1, 'Test venue', 'Test address') RETURNING id", [organizerId],
  );
  venueId = venue.id;
  categoryId = (await pool.query("SELECT id FROM categories WHERE slug='music'")).rows[0].id;
  await pool.query("INSERT INTO organizer_members (organizer_id, user_id, role) VALUES ($1, $2, 'STAFF'), ($1, $3, 'STAFF')",
    [organizerId, staff.id, unassigned.id]);
});

after(async () => {
  try { await app?.close(); } finally { await pool.end(); }
});

async function fixture({ quantity = 1, hoursUntilEvent = 1 } = {}) {
  const { rows: [event] } = await pool.query(
    `INSERT INTO events (organizer_id, venue_id, category_id, title, slug, status, starts_at, ends_at)
     VALUES ($1, $2, $3, 'Ticket test', $4, 'ON_SALE', now() + make_interval(hours => $5), now() + make_interval(hours => $5 + 1)) RETURNING id`,
    [organizerId, venueId, categoryId, randomUUID(), hoursUntilEvent],
  );
  const { rows: [tier] } = await pool.query(
    `INSERT INTO ticket_types (event_id, name, price, max_per_order, sale_starts_at, sale_ends_at)
     VALUES ($1, 'Standard', 150000, $2, now() - interval '1 hour', now() + interval '30 minutes') RETURNING id`, [event.id, quantity],
  );
  await pool.query('INSERT INTO ticket_inventory (ticket_type_id, capacity) VALUES ($1, $2)', [tier.id, quantity]);
  const { data: booking } = await expectResponse(request('/bookings', {
    method: 'POST', user: buyer, key: randomUUID(), body: { eventId: event.id, items: [{ ticketTypeId: tier.id, quantity }] },
  }), 201);
  return { eventId: event.id, bookingId: booking.id };
}

async function pay({ bookingId }) {
  const { data: payment } = await expectResponse(request(`/bookings/${bookingId}/payments/vnpay`, { method: 'POST', user: buyer }), 200);
  const payDate = new Date(Date.now() + 7 * 3600_000).toISOString().slice(0, 19).replace(/[-:T]/g, '');
  const fields = new URLSearchParams({
    vnp_TmnCode: merchant, vnp_TxnRef: payment.merchantReference, vnp_Amount: (BigInt(payment.amount) * 100n).toString(),
    vnp_ResponseCode: '00', vnp_TransactionStatus: '00', vnp_TransactionNo: String(++transactionSequence), vnp_PayDate: payDate,
  });
  fields.sort();
  const signed = fields.toString();
  return `/payments/vnpay/ipn?${signed}&vnp_SecureHash=${createHmac('sha512', paymentSecret).update(signed).digest('hex')}`;
}

async function confirm(booking) {
  const ipn = await pay(booking);
  assert.equal((await expectResponse(request(ipn), 200)).RspCode, '00');
  return ipn;
}

function ticketRows(bookingId) {
  return pool.query(`SELECT t.id,t.sequence,t.status,t.qr_token_hash FROM tickets t JOIN booking_items bi ON bi.id=t.booking_item_id
    WHERE bi.booking_id=$1 ORDER BY t.sequence`, [bookingId]).then(({ rows }) => rows);
}

function codeFor(ticketId) {
  return createHmac('sha256', ticketSecret).update(`eventra:ticket:${ticketId}`).digest('base64url');
}

function staffPath(eventId) {
  return `/organizers/${organizerId}/events/${eventId}/staff`;
}

function assign(eventId, member = staff, actor = owner) {
  return request(`${staffPath(eventId)}/${member.id}`, { method: 'PUT', user: actor });
}

function scan(eventId, user, token) {
  return request(`/events/${eventId}/check-ins`, { method: 'POST', user, body: { token } });
}

async function mailFor(bookingId) {
  const response = await fetch(`${inbox}/api/v1/search?${new URLSearchParams({ query: `to:${buyer.email}` })}`, { signal: AbortSignal.timeout(4_000) });
  assert.equal(response.status, 200);
  const { messages } = await response.json();
  const matching = [];
  for (const { ID, Subject } of messages ?? []) {
    if (Subject !== 'Your Eventra tickets') continue;
    const detail = await fetch(`${inbox}/api/v1/message/${ID}`, { signal: AbortSignal.timeout(4_000) });
    assert.equal(detail.status, 200);
    const email = await detail.json();
    if (email.Text.includes(`Booking: ${bookingId}`)) matching.push(email);
  }
  return matching;
}

test('confirmed payment issues each QR once, emails it and lets only its owner retrieve it', async () => {
  const fixtureBooking = await fixture({ quantity: 2 });
  await delivery.run();
  assert.deepEqual(await ticketRows(fixtureBooking.bookingId), []);
  const ipn = await confirm(fixtureBooking);
  assert.equal((await expectResponse(request(ipn), 200)).RspCode, '02');
  await Promise.all([delivery.run(), delivery.run()]);
  await delivery.run();

  const tickets = await ticketRows(fixtureBooking.bookingId);
  assert.deepEqual(tickets.map(({ sequence, status }) => [sequence, status]), [[1, 'ISSUED'], [2, 'ISSUED']]);
  const token = codeFor(tickets[0].id);
  assert.notEqual(token, codeFor(tickets[1].id));
  assert.equal(tickets[0].qr_token_hash, createHash('sha256').update(token).digest('hex'));
  const { data } = await expectResponse(request('/tickets?limit=1', { user: buyer }), 200);
  assert.equal(data.total, 2);
  assert.equal(data.items[0].bookingId, fixtureBooking.bookingId);
  assert.ok(!Object.hasOwn(data.items[0], 'qrTokenHash'));
  assert.equal((await expectResponse(request('/tickets', { user: outsider }), 200)).data.total, 0);
  await expectResponse(request(`/tickets/${tickets[0].id}/qr`, { user: outsider }), 404);
  const qr = await request(`/tickets/${tickets[0].id}/qr`, { user: buyer });
  assert.equal(qr.status, 200);
  assert.equal(qr.headers.get('content-type'), 'image/png');
  assert.equal(qr.headers.get('cache-control'), 'no-store');
  const png = Buffer.from(await qr.arrayBuffer());
  assert.deepEqual(png.subarray(0, 8), pngSignature);
  assert.deepEqual(png, await QRCode.toBuffer(token, { width: 320 }));

  const emails = await mailFor(fixtureBooking.bookingId);
  assert.equal(emails.length, 1);
  assert.deepEqual(emails[0].Attachments.map(({ FileName }) => FileName).sort(), tickets.map(({ id }) => `eventra-${id}.png`).sort());
});

test('event staff assignment is scoped and check-in enforces membership and event window', async () => {
  const active = await fixture();
  const early = await fixture({ hoursUntilEvent: 3 });
  await confirm(active);
  await delivery.run();
  const [ticket] = await ticketRows(active.bookingId);
  const token = codeFor(ticket.id);

  await expectResponse(assign(active.eventId, staff, outsider), 403);
  await expectResponse(assign(active.eventId, externalStaff), 404);
  await expectResponse(scan(active.eventId, buyer, token), 403);
  await expectResponse(scan(active.eventId, staff, token), 403);
  await expectResponse(assign(active.eventId), 204);
  await expectResponse(assign(active.eventId), 204);
  const { data } = await expectResponse(request(staffPath(active.eventId), { user: owner }), 200);
  assert.deepEqual(data.items, [{ userId: staff.id }]);
  await expectResponse(scan(active.eventId, unassigned, token), 403);
  await expectResponse(assign(early.eventId), 204);
  await expectResponse(scan(early.eventId, staff, token), 409);
  await expectResponse(scan(active.eventId, staff, 'invalid'), 400);
  await expectResponse(scan(active.eventId, staff, randomBytes(32).toString('base64url')), 404);

  await pool.query('DELETE FROM organizer_members WHERE organizer_id=$1 AND user_id=$2', [organizerId, staff.id]);
  await expectResponse(scan(active.eventId, staff, token), 403);
  await pool.query("INSERT INTO organizer_members (organizer_id,user_id,role) VALUES ($1,$2,'STAFF')", [organizerId, staff.id]);
  await expectResponse(request(`${staffPath(active.eventId)}/${staff.id}`, { method: 'DELETE', user: owner }), 204);
  await expectResponse(scan(active.eventId, staff, token), 403);
  assert.equal((await ticketRows(active.bookingId))[0].status, 'ISSUED');
});

test('simultaneous scans allow one check-in and append an audit record for each outcome', async () => {
  const booking = await fixture();
  const otherEvent = await fixture();
  await confirm(booking);
  await delivery.run();
  const [ticket] = await ticketRows(booking.bookingId);
  await expectResponse(assign(booking.eventId), 204);
  await expectResponse(assign(otherEvent.eventId), 204);
  const token = codeFor(ticket.id);
  await expectResponse(scan(otherEvent.eventId, staff, token), 404);
  const responses = await Promise.all([scan(booking.eventId, staff, token), scan(booking.eventId, staff, token)]);
  assert.deepEqual(responses.map(({ status }) => status).sort(), [201, 409]);
  const { data } = await responses.find(({ ok }) => ok).json();
  assert.equal(data.ticketId, ticket.id);
  assert.equal(data.staffId, staff.id);
  const count = await pool.query('SELECT ticket_id FROM check_ins WHERE ticket_id=$1', [ticket.id]);
  assert.equal(count.rowCount, 1);
  assert.equal((await ticketRows(booking.bookingId))[0].status, 'USED');
  await expectResponse(request(`/tickets/${ticket.id}/qr`, { user: buyer }), 409);
  const audit = await pool.query('SELECT action, metadata FROM audit_logs WHERE entity_id=$1', [ticket.id]);
  assert.equal(audit.rowCount, 2);
  assert.deepEqual(Object.fromEntries(audit.rows.map(({ action, metadata }) => [action, metadata.outcome])), {
    'ticket.checked_in': 'ACCEPTED', 'ticket.check_in_rejected': 'TICKET_UNAVAILABLE',
  });
  assert.ok(!JSON.stringify(audit.rows).includes(token));
});

test('void tickets are rejected and cancellation before issuance suppresses tickets and email', async () => {
  const issued = await fixture();
  await confirm(issued);
  await delivery.run();
  const [ticket] = await ticketRows(issued.bookingId);
  await expectResponse(assign(issued.eventId), 204);
  await pool.query("UPDATE tickets SET status='VOID' WHERE id=$1", [ticket.id]);
  await expectResponse(scan(issued.eventId, staff, codeFor(ticket.id)), 409);
  await expectResponse(request(`/tickets/${ticket.id}/qr`, { user: buyer }), 409);

  const cancelled = await fixture();
  await confirm(cancelled);
  await expectResponse(request(`/organizers/${organizerId}/events/${cancelled.eventId}/cancel`, { method: 'POST', user: owner }), 200);
  await delivery.run();
  assert.deepEqual(await ticketRows(cancelled.bookingId), []);
  assert.deepEqual(await mailFor(cancelled.bookingId), []);
  const { rows } = await pool.query('SELECT type, processed_at FROM outbox_events WHERE booking_id=$1', [cancelled.bookingId]);
  assert.equal(rows.length, 1);
  assert.ok(rows[0].processed_at);
});

test('failed SMTP retries pending email while retaining the issued ticket and QR', async () => {
  const booking = await fixture();
  await confirm(booking);
  const mail = app.get(MailService);
  const original = mail.send;
  let attempts = 0;
  mail.send = async () => { attempts++; throw new Error('SMTP unavailable'); };
  let tickets;
  try {
    await delivery.run();
    await delivery.run();
    assert.equal(attempts, 1);
    tickets = await ticketRows(booking.bookingId);
    assert.equal(tickets.length, 1);
    assert.deepEqual(await mailFor(booking.bookingId), []);
    const { rows: [email] } = await pool.query("SELECT processed_at, available_at > now() AS delayed FROM outbox_events WHERE booking_id=$1 AND type='TICKETS_EMAIL'", [booking.bookingId]);
    assert.deepEqual(email, { processed_at: null, delayed: true });
  } finally {
    mail.send = original;
  }

  await pool.query("UPDATE outbox_events SET available_at=now() WHERE booking_id=$1 AND type='TICKETS_EMAIL'", [booking.bookingId]);
  await delivery.run();
  assert.deepEqual(await ticketRows(booking.bookingId), tickets);
  assert.equal((await mailFor(booking.bookingId)).length, 1);
});

test('large orders resume in bounded batches and receive one confirmation email', async () => {
  const booking = await fixture({ quantity: 201 });
  await confirm(booking);
  await delivery.run();
  assert.equal((await ticketRows(booking.bookingId)).length, 200);
  assert.deepEqual(await mailFor(booking.bookingId), []);
  await delivery.run();
  await delivery.run();
  assert.deepEqual((await ticketRows(booking.bookingId)).map(({ sequence }) => sequence), Array.from({ length: 201 }, (_, i) => i + 1));
  const emails = await mailFor(booking.bookingId);
  assert.equal(emails.length, 1);
  assert.match(emails[0].Text, /GET \/api\/v1\/tickets/);
  assert.equal(emails[0].Attachments?.length ?? 0, 0);
});

test('the scheduled job automatically issues and sends a paid ticket', { timeout: 18_000 }, async () => {
  const booking = await fixture();
  await confirm(booking);
  try {
    cron.start();
    const deadline = Date.now() + 14_000;
    while (Date.now() < deadline) {
      const { rows: [email] } = await pool.query("SELECT processed_at FROM outbox_events WHERE booking_id=$1 AND type='TICKETS_EMAIL'", [booking.bookingId]);
      if (email?.processed_at) {
        assert.equal((await ticketRows(booking.bookingId)).length, 1);
        assert.equal((await mailFor(booking.bookingId)).length, 1);
        return;
      }
      await delay(250);
    }
    assert.fail('A scheduled ticket delivery was not observed');
  } finally {
    await cron.stop();
  }
});
