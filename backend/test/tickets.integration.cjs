const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { createHash, createHmac, randomBytes, randomUUID } = require('node:crypto');
const { once } = require('node:events');
const { setTimeout: delay } = require('node:timers/promises');
const { after, before, test } = require('node:test');
const { NestFactory } = require('@nestjs/core');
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
const { TicketEmailService } = require('../dist/modules/tickets/ticket-email.service');
const { TicketIssuanceService } = require('../dist/modules/tickets/ticket-issuance.service');
const { createQueueRedis, createQueues, queuePrefix } = require('../dist/queue/queues');
const pool = new Pool({ connectionString: database });
const inbox = `http://127.0.0.1:${process.env.EVENTRA_TEST_MAILPIT_PORT || '8026'}`;
const password = 'eventra-ticket-test-passphrase';
const pngSignature = Buffer.from('89504e470d0a1a0a', 'hex');
let app, base, buyer, outsider, owner, staff, unassigned, externalStaff, organizerId, venueId, categoryId;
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
  return { eventId: event.id, bookingId: booking.id, ticketTypeId: tier.id };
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

async function outbox(bookingId, type) {
  const { rows: [event] } = await pool.query(
    'SELECT id, processed_at FROM outbox_events WHERE booking_id=$1 AND type=$2', [bookingId, type],
  );
  return event;
}

async function deliver({ eventId, bookingId }) {
  const pending = await outbox(bookingId, 'BOOKING_CONFIRMED');
  if (pending && await app.get(TicketIssuanceService).issue({ id: pending.id, eventId, bookingId })) return;
  const email = await outbox(bookingId, 'TICKETS_EMAIL');
  if (email) await app.get(TicketEmailService).deliver(email.id, bookingId);
}

test('confirmed payment issues each QR once, emails it and lets only its owner retrieve it', async () => {
  const fixtureBooking = await fixture({ quantity: 2 });
  await deliver(fixtureBooking);
  assert.deepEqual(await ticketRows(fixtureBooking.bookingId), []);
  const ipn = await confirm(fixtureBooking);
  assert.equal((await expectResponse(request(ipn), 200)).RspCode, '02');
  await Promise.all([deliver(fixtureBooking), deliver(fixtureBooking)]);
  await deliver(fixtureBooking);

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
  await deliver(active);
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
  await deliver(booking);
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
  await deliver(issued);
  const [ticket] = await ticketRows(issued.bookingId);
  await expectResponse(assign(issued.eventId), 204);
  await pool.query("UPDATE tickets SET status='VOID' WHERE id=$1", [ticket.id]);
  await expectResponse(scan(issued.eventId, staff, codeFor(ticket.id)), 409);
  await expectResponse(request(`/tickets/${ticket.id}/qr`, { user: buyer }), 409);

  const cancelled = await fixture();
  await confirm(cancelled);
  await expectResponse(request(`/organizers/${organizerId}/events/${cancelled.eventId}/cancel`, { method: 'POST', user: owner }), 200);
  await deliver(cancelled);
  assert.deepEqual(await ticketRows(cancelled.bookingId), []);
  assert.deepEqual(await mailFor(cancelled.bookingId), []);
  assert.ok((await outbox(cancelled.bookingId, 'BOOKING_CONFIRMED')).processed_at);
  assert.equal(await outbox(cancelled.bookingId, 'TICKETS_EMAIL'), undefined);
});

test('failed SMTP leaves the email pending while retaining the issued ticket and QR', async () => {
  const booking = await fixture();
  await confirm(booking);
  const mail = app.get(MailService);
  const original = mail.send;
  let attempts = 0;
  mail.send = async () => { attempts++; throw new Error('SMTP unavailable'); };
  let tickets;
  try {
    await assert.rejects(deliver(booking), /Ticket email delivery failed/);
    assert.equal(attempts, 1);
    tickets = await ticketRows(booking.bookingId);
    assert.equal(tickets.length, 1);
    assert.deepEqual(await mailFor(booking.bookingId), []);
    assert.equal((await outbox(booking.bookingId, 'TICKETS_EMAIL')).processed_at, null);
  } finally {
    mail.send = original;
  }

  await deliver(booking);
  assert.deepEqual(await ticketRows(booking.bookingId), tickets);
  assert.equal((await mailFor(booking.bookingId)).length, 1);
});

test('large orders resume in bounded batches and receive one confirmation email', async () => {
  const booking = await fixture({ quantity: 201 });
  await confirm(booking);
  await deliver(booking);
  assert.equal((await ticketRows(booking.bookingId)).length, 200);
  assert.deepEqual(await mailFor(booking.bookingId), []);
  await deliver(booking);
  await deliver(booking);
  assert.deepEqual((await ticketRows(booking.bookingId)).map(({ sequence }) => sequence), Array.from({ length: 201 }, (_, i) => i + 1));
  const emails = await mailFor(booking.bookingId);
  assert.equal(emails.length, 1);
  assert.match(emails[0].Text, /GET \/api\/v1\/tickets/);
  assert.equal(emails[0].Attachments?.length ?? 0, 0);
});

async function until(label, read, timeout = 12_000) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    const result = await read();
    if (result) return result;
    await delay(200);
  }
  assert.fail(`Timed out waiting for ${label}`);
}

async function testQueues(t) {
  const db = new URL(database);
  const redisUrl = process.env.EVENTRA_TEST_QUEUE_REDIS_URL || 'redis://127.0.0.1:6380';
  const redis = new URL(redisUrl);
  assert.ok(['127.0.0.1', 'localhost', '[::1]'].includes(db.hostname) && db.pathname.endsWith('_test'));
  assert.ok(['127.0.0.1', 'localhost', '[::1]'].includes(redis.hostname));
  const env = { ...process.env, QUEUE_REDIS_URL: redisUrl };
  const connection = createQueueRedis({ REDIS_URL: redisUrl });
  connection.on('error', () => undefined);
  const queues = createQueues(connection, queuePrefix(database));
  t.after(async () => {
    try {
      for (const queue of Object.values(queues)) {
        try { await queue.obliterate({ force: true }); } finally { await queue.close(); }
      }
    } finally {
      connection.disconnect();
    }
  });
  return { queues, env };
}

function startWorker(env) {
  return spawn(process.execPath, ['dist/queue/worker.js'], {
    env: { ...env, METRICS_TOKEN: '' },
    stdio: ['ignore', 'ignore', 'inherit'],
  });
}

async function killProcess(child) {
  if (!child || child.exitCode !== null || child.signalCode !== null) return;
  const stopped = once(child, 'exit');
  assert.ok(child.kill('SIGKILL'));
  await stopped;
}

test('worker crash preserves committed ticket batches and reconciliation restores a missing expiry job', { timeout: 160_000 }, async (t) => {
  const { queues, env } = await testQueues(t);
  const paid = await fixture({ quantity: 201 });
  const hold = await fixture();
  await confirm(paid);
  const { id: expiryId } = await outbox(hold.bookingId, 'BOOKING_EXPIRY');
  const { id: issuanceId } = await outbox(paid.bookingId, 'BOOKING_CONFIRMED');
  await pool.query(`
    WITH deadline AS (
      UPDATE bookings SET created_at=now()-interval '9 minutes 40 seconds', expires_at=now()+interval '20 seconds'
      WHERE id=$1 RETURNING expires_at
    )
    UPDATE outbox_events SET available_at=deadline.expires_at FROM deadline WHERE outbox_events.id=$2
  `, [hold.bookingId, expiryId]);

  // Block the second batch after the first batch commits, then kill the real worker.
  await pool.query(`
    CREATE FUNCTION pause_second_ticket_batch() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN
      IF NEW.sequence > 200 THEN PERFORM pg_advisory_xact_lock(7205610); END IF;
      RETURN NEW;
    END $$;
    CREATE TRIGGER pause_second_ticket_batch BEFORE INSERT ON tickets
    FOR EACH ROW EXECUTE FUNCTION pause_second_ticket_batch()
  `);
  const lock = await pool.connect();
  let worker;
  try {
    await lock.query('SELECT pg_advisory_lock(7205610)');
    worker = startWorker(env);
    const delayed = await until('expiry job in delayed queue', async () => {
      const job = await queues.BOOKING_EXPIRY.getJob(expiryId);
      return job && await job.isDelayed() && job;
    });
    const firstBatch = await until('first batch committed', async () => {
      const rows = await ticketRows(paid.bookingId);
      return rows.length === 200 && rows;
    });
    assert.equal(await (await queues.BOOKING_CONFIRMED.getJob(issuanceId)).isActive(), true);
    await killProcess(worker);
    await delayed.remove();
    assert.deepEqual(await ticketRows(paid.bookingId), firstBatch);
    assert.equal(await outbox(paid.bookingId, 'TICKETS_EMAIL'), undefined);
    await lock.query('SELECT pg_advisory_unlock(7205610)');

    const issuanceDeadline = Date.now() + 120_000;
    worker = startWorker(env);
    await until('missing expiry job processed from outbox', async () =>
      (await outbox(hold.bookingId, 'BOOKING_EXPIRY'))?.processed_at, 45_000);
    // BullMQ can wait for the previous stalled-check lock, then mark and recover the job on separate scans.
    try {
      await until('reissued job and email after worker restart', async () =>
        (await outbox(paid.bookingId, 'TICKETS_EMAIL'))?.processed_at, issuanceDeadline - Date.now());
    } catch (error) {
      const job = await queues.BOOKING_CONFIRMED.getJob(issuanceId);
      t.diagnostic(`Issuance job state ${await job?.getState() ?? 'missing'} with ${job?.attemptsMade ?? 0} failed attempts`);
      throw error;
    }
    const tickets = await ticketRows(paid.bookingId);
    assert.equal(tickets.length, 201);
    assert.deepEqual(tickets.slice(0, 200), firstBatch);
    assert.equal((await mailFor(paid.bookingId)).length, 1);
    const { rows: [state] } = await pool.query(`
      SELECT b.status, i.reserved, i.sold
      FROM bookings b CROSS JOIN ticket_inventory i WHERE b.id = $1 AND i.ticket_type_id = $2
    `, [hold.bookingId, hold.ticketTypeId]);
    assert.deepEqual(state, { status: 'EXPIRED', reserved: 0, sold: 0 });
  } finally {
    await killProcess(worker);
    await lock.query('SELECT pg_advisory_unlock_all()');
    lock.release();
    await pool.query('DROP TRIGGER pause_second_ticket_batch ON tickets; DROP FUNCTION pause_second_ticket_batch()');
  }
});

test('worker keeps failed email after five attempts and the retry command delivers it once', { timeout: 60_000 }, async (t) => {
  const { queues, env } = await testQueues(t);
  const paid = await fixture();
  await confirm(paid);
  let worker = startWorker({ ...env, SMTP_PORT: '1' });
  let board;
  try {
    const failed = await until('email in failed queue', async () => {
      const email = await outbox(paid.bookingId, 'TICKETS_EMAIL');
      if (!email) return;
      const job = await queues.TICKETS_EMAIL.getJob(email.id);
      return job && await job.isFailed() && job;
    }, 35_000);
    assert.equal(failed.attemptsMade, 5);
    assert.equal((await outbox(paid.bookingId, 'TICKETS_EMAIL')).processed_at, null);
    const tickets = await ticketRows(paid.bookingId);
    assert.equal(tickets.length, 1);
    assert.deepEqual(await mailFor(paid.bookingId), []);

    board = spawn(process.execPath, ['dist/queue/board.js'], {
      env: { ...env, QUEUE_BOARD_PORT: '0' }, stdio: ['ignore', 'pipe', 'inherit'],
    });
    let output = '';
    board.stdout.on('data', (chunk) => { output += chunk.toString(); });
    const boardUrl = await until('Bull Board server', () => output.match(/http:\/\/127\.0\.0\.1:\d+\/queues/)?.[0]);
    const response = await fetch(`${boardUrl}/api/queues?activeQueue=ticket-email&status=failed`, {
      signal: AbortSignal.timeout(5_000),
    });
    assert.equal(response.status, 200);
    const { queues: visibleQueues } = await response.json();
    const emailQueue = visibleQueues.find(({ name }) => name === 'ticket-email');
    assert.equal(emailQueue.readOnlyMode, true);
    assert.ok(emailQueue.jobs.some(({ id }) => id === failed.id));

    await killProcess(worker);
    worker = startWorker(env);
    const retry = spawn(process.execPath, ['dist/queue/retry.js', 'ticket-email', failed.id], { env, stdio: 'inherit' });
    const [code] = await once(retry, 'exit');
    assert.equal(code, 0);
    await until('retried email acknowledged', async () => (await outbox(paid.bookingId, 'TICKETS_EMAIL')).processed_at);
    assert.deepEqual(await ticketRows(paid.bookingId), tickets);
    assert.equal((await mailFor(paid.bookingId)).length, 1);
  } finally {
    await killProcess(board);
    await killProcess(worker);
  }
});
