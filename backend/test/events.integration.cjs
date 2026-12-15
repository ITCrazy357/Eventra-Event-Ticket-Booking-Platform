const assert = require('node:assert/strict');
const { randomBytes, randomUUID } = require('node:crypto');
const { after, before, test } = require('node:test');
const { setTimeout: delay } = require('node:timers/promises');
const { NestFactory } = require('@nestjs/core');
const { CreateBucketCommand, DeleteBucketCommand, DeleteObjectCommand, ListObjectsV2Command, S3Client } = require('@aws-sdk/client-s3');
const { Pool } = require('pg');

const database = process.env.EVENTRA_TEST_DATABASE_URL;
assert.ok(database, 'Set EVENTRA_TEST_DATABASE_URL to the migrated and seeded test database');
const bucket = `eventra-events-${randomUUID()}`;
const endpoint = `http://127.0.0.1:${process.env.EVENTRA_TEST_S3_PORT || '9095'}`;
const credentials = { accessKeyId: 'eventra-test', secretAccessKey: 'eventra-test-only' };
Object.assign(process.env, {
  DATABASE_URL: database,
  REDIS_URL: process.env.REDIS_URL || 'redis://127.0.0.1:6380',
  AUTH_JWT_SECRET: randomBytes(32).toString('hex'),
  TICKET_QR_SECRET: randomBytes(32).toString('hex'),
  S3_BUCKET: bucket,
  S3_REGION: 'us-east-1',
  S3_ENDPOINT: endpoint,
  S3_ACCESS_KEY_ID: credentials.accessKeyId,
  S3_SECRET_ACCESS_KEY: credentials.secretAccessKey,
});

const { AppModule } = require('../dist/app.module');
const { configureApp } = require('../dist/configure-app');
const { CatalogCacheService } = require('../dist/modules/events/catalog-cache.service');
const { hashPassword } = require('../dist/modules/auth/auth-credentials');
const pool = new Pool({ connectionString: database });
const s3 = new S3Client({ region: 'us-east-1', endpoint, forcePathStyle: true, credentials });
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+j4Z0AAAAASUVORK5CYII=', 'base64');
const suffix = randomUUID();
const password = 'eventra-fixture-passphrase';
const now = Date.now();
const minutes = (offset) => new Date(now + offset * 60_000).toISOString();

let app;
let base;
let bucketCreated = false;
let owner, outsider, manager, staff, admin, buyer, organizerId, otherOrganizerId;
let category, venue, otherVenue, event, ticket;

async function createUser(role, passwordHash) {
  const email = `${randomUUID()}@eventra.test`;
  const { rows: [user] } = await pool.query(
    'INSERT INTO users (email, password_hash, email_verified_at) VALUES ($1, $2, now()) RETURNING id', [email, passwordHash],
  );
  await pool.query('INSERT INTO user_roles (user_id, role_name) VALUES ($1, $2)', [user.id, role]);
  const { accessToken } = await json('/auth/login', 200, { method: 'POST', body: { email, password } });
  return { id: user.id, accessToken };
}

async function request(path, status, { method = 'GET', body, user, key } = {}) {
  const headers = {};
  if (user) headers.authorization = `Bearer ${user.accessToken}`;
  if (key) headers['idempotency-key'] = key;
  let content = body;
  if (body && !(body instanceof FormData)) {
    headers['content-type'] = 'application/json';
    content = JSON.stringify(body);
  }
  const response = await fetch(`${base}${path}`, { method, body: content, headers, signal: AbortSignal.timeout(12_000) });
  if (response.status !== status) {
    const error = await response.clone().json().catch(() => ({}));
    assert.equal(response.status, status, `${method} ${path}: ${JSON.stringify(error.error?.message ?? '')}`);
  }
  return response;
}

async function json(path, status, options) {
  return (await (await request(path, status, options)).json()).data;
}

function managementPath(id = organizerId) {
  return `/organizers/${id}/events`;
}

function eventPath() {
  return `${managementPath()}/${event.id}`;
}

function eventInput(slug, overrides = {}) {
  return { slug, title: `Event ${slug}`, categoryId: category.id, venueId: venue.id, startsAt: minutes(240), endsAt: minutes(360), ...overrides };
}

function ticketInput(name, overrides = {}) {
  return { name, price: '175000', capacity: 20, saleStartsAt: minutes(60), saleEndsAt: minutes(180), ...overrides };
}

function asBanner(bytes) {
  const form = new FormData();
  form.append('file', new Blob([bytes], { type: 'image/png' }), 'banner.png');
  return form;
}

before(async () => {
  await s3.send(new CreateBucketCommand({ Bucket: bucket }));
  bucketCreated = true;
  app = await NestFactory.create(AppModule, { logger: false, abortOnError: false });
  configureApp(app);
  await app.listen(0, '127.0.0.1');
  base = `${await app.getUrl()}/api/v1`;
  const passwordHash = await hashPassword(password);
  owner = await createUser('ORGANIZER', passwordHash);
  outsider = await createUser('ORGANIZER', passwordHash);
  manager = await createUser('ORGANIZER', passwordHash);
  staff = await createUser('STAFF', passwordHash);
  admin = await createUser('ADMIN', passwordHash);
  buyer = await createUser('CUSTOMER', passwordHash);

  const { rows } = await pool.query(
    `INSERT INTO organizers (owner_id, name, slug) VALUES ($1, 'First organizer', $2), ($3, 'Second organizer', $4) RETURNING id`,
    [owner.id, `first-${suffix}`, outsider.id, `second-${suffix}`],
  );
  [organizerId, otherOrganizerId] = rows.map(({ id }) => id);
  await pool.query(
    `INSERT INTO organizer_members (organizer_id, user_id, role) VALUES ($1, $2, 'MANAGER'), ($1, $3, 'STAFF')`,
    [organizerId, manager.id, staff.id],
  );
});

after(async () => {
  try {
    await app?.close();
  } finally {
    await pool.end();
    try {
      if (bucketCreated) {
        const { Contents = [] } = await s3.send(new ListObjectsV2Command({ Bucket: bucket }));
        for (const item of Contents) await s3.send(new DeleteObjectCommand({ Bucket: bucket, Key: item.Key }));
        await s3.send(new DeleteBucketCommand({ Bucket: bucket }));
      }
    } finally {
      s3.destroy();
    }
  }
});

test('categories and venues support CRUD with their respective roles and organizer scope', async () => {
  const input = { name: `Live ${suffix}`, slug: `live-${suffix}` };
  await request('/categories', 403, { method: 'POST', user: owner, body: input });
  category = await json('/categories', 201, { method: 'POST', user: admin, body: input });
  await request('/categories', 409, { method: 'POST', user: admin, body: input });
  assert.equal((await json(`/categories/${category.id}`, 200)).slug, input.slug);
  assert.equal((await json(`/categories/${category.id}`, 200, { method: 'PATCH', user: admin, body: { name: 'Updated music' } })).name, 'Updated music');
  assert.ok((await json('/categories?page=1&limit=1', 200)).total >= 1);
  const disposableCategory = await json('/categories', 201, { method: 'POST', user: admin, body: { name: `Disposable ${suffix}`, slug: `disposable-${suffix}` } });
  await request(`/categories/${disposableCategory.id}`, 204, { method: 'DELETE', user: admin });

  const venues = `/organizers/${organizerId}/venues`;
  const otherVenues = `/organizers/${otherOrganizerId}/venues`;
  const body = { name: 'Main Hall', address: '15 Nguyen Hue', timezone: 'Asia/Ho_Chi_Minh' };
  venue = await json(venues, 201, { method: 'POST', user: manager, body });
  otherVenue = await json(otherVenues, 201, { method: 'POST', user: outsider, body });
  await request(venues, 403, { user: staff });
  await request(venues, 403, { user: outsider });
  await request(`${venues}/${otherVenue.id}`, 404, { user: owner });
  assert.equal((await json(`${venues}/${venue.id}`, 200, { user: owner })).timezone, 'Asia/Ho_Chi_Minh');
  assert.equal((await json(`${venues}/${venue.id}`, 200, { method: 'PATCH', user: owner, body: { address: '17 Nguyen Hue' } })).address, '17 Nguyen Hue');
  const spare = await json(venues, 201, { method: 'POST', user: owner, body });
  await request(`${venues}/${spare.id}`, 204, { method: 'DELETE', user: owner });
  assert.equal((await json(venues, 200, { user: owner })).total, 1);
});

test('event CRUD scopes draft edits to the owner and validates related resources', async () => {
  const slug = `launch-${suffix}`;
  const input = eventInput(slug, { title: `Eventra launch ${suffix}` });
  await request(managementPath(), 400, { method: 'POST', user: owner, body: { ...input, endsAt: minutes(5) } });
  await request(managementPath(), 409, { method: 'POST', user: owner, body: { ...input, venueId: otherVenue.id } });
  event = await json(managementPath(), 201, { method: 'POST', user: owner, body: input });
  assert.equal(event.status, 'DRAFT');
  await request(`/events/${slug}`, 404);
  await request(eventPath(), 403, { method: 'PATCH', user: outsider, body: { title: 'Foreign edit' } });
  await request(`${managementPath(otherOrganizerId)}/${event.id}`, 404, { user: outsider });
  await request(eventPath(), 400, { method: 'PATCH', user: owner, body: { title: null } });
  assert.equal((await json(eventPath(), 200, { method: 'PATCH', user: owner, body: { description: 'Updated description' } })).description, 'Updated description');
  assert.equal((await json(managementPath(), 200, { user: manager })).total, 1);
  const spare = await json(managementPath(), 201, { method: 'POST', user: owner, body: eventInput(`spare-${suffix}`) });
  await request(`${managementPath()}/${spare.id}`, 204, { method: 'DELETE', user: owner });
  await request(`${managementPath()}/${spare.id}`, 404, { user: owner });
  await request(`/categories/${category.id}`, 409, { method: 'DELETE', user: admin });
  await request(`/organizers/${organizerId}/venues/${venue.id}`, 409, { method: 'DELETE', user: owner });
});

test('banner upload validates image bytes and replaces the object in S3', async () => {
  const path = `${eventPath()}/banner`;
  await request(path, 403, { method: 'PUT', user: outsider, body: asBanner(png) });
  await request(path, 400, { method: 'PUT', user: owner, body: asBanner(Buffer.from('not an image')) });
  assert.equal((await json(path, 200, { method: 'PUT', user: owner, body: asBanner(png) })).hasBanner, true);
  const before = await s3.send(new ListObjectsV2Command({ Bucket: bucket }));
  await request(path, 200, { method: 'PUT', user: owner, body: asBanner(png) });
  const after = await s3.send(new ListObjectsV2Command({ Bucket: bucket }));
  assert.equal(after.Contents.length, 1);
  assert.notEqual(after.Contents[0].Key, before.Contents[0].Key);
  await request(`/events/${event.slug}/banner`, 404);
});

test('review, sale windows and public catalog filters follow event state', async () => {
  const types = `${eventPath()}/ticket-types`;
  const submit = `${eventPath()}/submit`;
  const open = `${eventPath()}/open-sales`;
  const review = `/admin/events/${event.id}/review`;
  await request(review, 409, { method: 'POST', user: admin, body: { decision: 'approve' } });
  await request(submit, 409, { method: 'POST', user: owner });
  await request(types, 400, { method: 'POST', user: owner, body: ticketInput('Late', { saleEndsAt: minutes(300) }) });
  await request(types, 400, { method: 'POST', user: owner, body: ticketInput('Overflow', { price: '9999999999999999999' }) });
  ticket = await json(types, 201, { method: 'POST', user: owner, body: ticketInput('Standard') });
  const later = await json(types, 201, { method: 'POST', user: owner, body: ticketInput('Later') });
  const disposable = await json(types, 201, { method: 'POST', user: owner, body: ticketInput('Disposable') });
  await request(`${types}/${disposable.id}`, 204, { method: 'DELETE', user: owner });
  const updated = await json(`${types}/${ticket.id}`, 200, { method: 'PATCH', user: manager, body: { price: '190000', capacity: 18 } });
  assert.equal(updated.price, '190000');
  assert.equal(updated.inventory.capacity, 18);

  assert.equal((await json(submit, 200, { method: 'POST', user: owner })).status, 'PENDING');
  assert.ok((await json(`/admin/events?q=${suffix}`, 200, { user: admin })).items.some(({ id }) => id === event.id));
  await request(`/events/${event.slug}`, 404);
  await request(eventPath(), 409, { method: 'PATCH', user: owner, body: { title: 'Changed during review' } });
  await request(review, 403, { method: 'POST', user: owner, body: { decision: 'approve' } });
  await request(review, 400, { method: 'POST', user: admin, body: { decision: 'reject' } });
  assert.equal((await json(review, 200, { method: 'POST', user: admin, body: { decision: 'reject', reason: 'Update the event description' } })).status, 'REJECTED');
  await request(eventPath(), 200, { method: 'PATCH', user: owner, body: { description: 'Reviewed description' } });
  await request(submit, 200, { method: 'POST', user: owner });
  assert.equal((await json(review, 200, { method: 'POST', user: admin, body: { decision: 'approve' } })).status, 'PUBLISHED');
  await request(open, 409, { method: 'POST', user: owner });
  const picture = await request(`/events/${event.slug}/banner`, 200);
  assert.equal(picture.headers.get('content-type'), 'image/png');
  assert.deepEqual(Buffer.from(await picture.arrayBuffer()), png);

  await pool.query("UPDATE ticket_types SET sale_starts_at = now() - interval '1 minute' WHERE id = $1", [ticket.id]);
  assert.equal((await json(open, 200, { method: 'POST', user: owner })).status, 'ON_SALE');
  const current = await json(`/events/${event.slug}`, 200);
  assert.equal(current.ticketTypes.find(({ id }) => id === ticket.id).canBook, true);
  assert.equal(current.ticketTypes.find(({ id }) => id === later.id).canBook, false);
  await request(`${eventPath()}/complete`, 409, { method: 'POST', user: owner });
  await request(`${types}/${ticket.id}`, 409, { method: 'PATCH', user: owner, body: { price: '120000' } });
  const list = await json(`/events?q=${suffix}&categoryId=${category.id}&status=ON_SALE&from=${minutes(60)}&limit=1`, 200);
  assert.equal(list.total, 1);
  assert.equal(list.items[0].id, event.id);
  const next = await json(`/events?categoryId=${category.id}&page=2&limit=1`, 200);
  assert.equal(next.total, 1);
  assert.deepEqual(next.items, []);
  await request('/events?status=DRAFT', 400);
  await request(`/events?from=${minutes(600)}&to=${minutes(60)}`, 400);

  await pool.query("UPDATE ticket_types SET sale_starts_at = now() - interval '2 minutes', sale_ends_at = now() - interval '1 minute' WHERE id = $1", [ticket.id]);
  assert.equal((await json(`/events/${event.slug}`, 200)).ticketTypes.find(({ id }) => id === ticket.id).canBook, false);
});

test('public cache coalesces cold reads and refreshes committed catalog edits', async () => {
  const cache = app.get(CatalogCacheService);
  const variant = `fixture-${suffix}`;
  let loads = 0;
  const read = () => cache.read(variant, async () => {
    loads++;
    await delay(120);
    return { items: [], limit: 20 };
  });
  const results = await Promise.all(Array.from({ length: 8 }, read));
  assert.equal(loads, 1);
  assert.equal(results.filter(({ cache }) => cache === 'MISS').length, 1);
  assert.ok(results.some(({ cache }) => cache === 'COALESCED'));
  assert.equal((await read()).cache, 'HIT');

  const list = '/events?status=ON_SALE';
  await request(list, 200);
  const warm = await request(list, 200);
  assert.equal(warm.headers.get('x-catalog-cache'), 'HIT');
  assert.ok((await warm.json()).data.items.some(({ id }) => id === event.id));
  await pool.query('UPDATE venues SET name = $1 WHERE id = $2', ['Renamed venue', venue.id]);
  const fresh = await request(list, 200);
  assert.equal(fresh.headers.get('x-catalog-cache'), 'MISS');
  assert.equal((await fresh.json()).data.items.find(({ id }) => id === event.id).venue.name, 'Renamed venue');
});

test('Redis disconnect falls back to PostgreSQL and booking still updates live availability', async () => {
  const cache = app.get(CatalogCacheService);
  const list = '/events?status=ON_SALE';
  assert.equal((await request(list, 200)).headers.get('x-catalog-cache'), 'HIT');
  cache.onModuleDestroy();
  try {
    await pool.query('UPDATE venues SET name = $1 WHERE id = $2', ['Updated while offline', venue.id]);
    const fallback = await request(list, 200);
    assert.equal(fallback.headers.get('x-catalog-cache'), 'BYPASS');
    assert.equal((await fallback.json()).data.items.find(({ id }) => id === event.id).venue.name, 'Updated while offline');

    await pool.query("UPDATE ticket_types SET sale_ends_at = now() + interval '1 hour' WHERE id = $1", [ticket.id]);
    const created = await json('/bookings', 201, {
      method: 'POST', user: buyer, key: randomUUID(), body: { eventId: event.id, items: [{ ticketTypeId: ticket.id, quantity: 1 }] },
    });
    const detail = await json(`/events/${event.slug}`, 200);
    assert.equal(detail.ticketTypes.find(({ id }) => id === ticket.id).available, 17);
    await request(`/bookings/${created.id}/cancel`, 200, { method: 'POST', user: buyer });
  } finally {
    cache.onModuleInit();
  }
  for (let attempt = 0; attempt < 40; attempt++) {
    const response = await request(list, 200);
    const v = (await response.json()).data.items.find(({ id }) => id === event.id).venue;
    assert.equal(v.name, 'Updated while offline');
    if (response.headers.get('x-catalog-cache') === 'HIT') return;
    await delay(25);
  }
  assert.fail('Redis cache did not reconnect');
});

test('cancellation rolls back inconsistent payments and queues one refund per applied payment', async () => {
  const { rows: [hold, paid, inconsistent] } = await pool.query(
    `INSERT INTO bookings (user_id, event_id, request_key, total_amount, status)
     VALUES ($1, $2, 'hold', 380000, 'PENDING_PAYMENT'), ($1, $2, 'paid', 190000, 'CONFIRMED'),
            ($1, $2, 'inconsistent', 190000, 'CONFIRMED') RETURNING id`, [buyer.id, event.id],
  );
  const { rows: [, issuedItem] } = await pool.query(
    `INSERT INTO booking_items (booking_id, event_id, ticket_type_id, quantity, unit_price)
     VALUES ($1, $3, $4, 2, 190000), ($2, $3, $4, 1, 190000) RETURNING id`, [hold.id, paid.id, event.id, ticket.id],
  );
  await pool.query('UPDATE ticket_inventory SET reserved = 2, sold = 1 WHERE ticket_type_id = $1', [ticket.id]);
  await pool.query('INSERT INTO tickets (booking_item_id, sequence, qr_token_hash) VALUES ($1, 1, $2)', [issuedItem.id, randomUUID()]);
  const { rows: [payment] } = await pool.query(
    `INSERT INTO payments (booking_id, provider, merchant_reference, provider_payment_id, amount, status, paid_at, applied_at)
     VALUES ($1, 'TEST', $2, $2, 190000, 'SUCCESS', now(), now()) RETURNING id`, [paid.id, randomUUID()],
  );
  const cancel = `${eventPath()}/cancel`;
  await request(cancel, 409, { method: 'POST', user: owner });
  assert.equal((await json(eventPath(), 200, { user: owner })).status, 'ON_SALE');
  assert.equal((await pool.query('SELECT reserved FROM ticket_inventory WHERE ticket_type_id = $1', [ticket.id])).rows[0].reserved, 2);
  assert.equal((await pool.query('SELECT status FROM bookings WHERE id = $1', [hold.id])).rows[0].status, 'PENDING_PAYMENT');
  assert.equal((await pool.query('SELECT id FROM refund_requests WHERE payment_id = $1', [payment.id])).rowCount, 0);
  await pool.query('DELETE FROM bookings WHERE id = $1', [inconsistent.id]);

  const results = await Promise.all([
    json(cancel, 200, { method: 'POST', user: owner }), json(cancel, 200, { method: 'POST', user: owner }),
  ]);
  assert.deepEqual(results.map(({ event: cancelled, refundRequests }) => [cancelled.status, refundRequests]), [['CANCELLED', 1], ['CANCELLED', 1]]);
  const { rows: [refund] } = await pool.query(
    'SELECT r.amount, r.status, p.status AS payment_status FROM refund_requests r JOIN payments p ON p.id=r.payment_id WHERE p.id=$1',
    [payment.id],
  );
  assert.deepEqual(refund, { amount: '190000', status: 'PENDING', payment_status: 'REFUND_PENDING' });
  const bookings = await pool.query('SELECT id, status FROM bookings WHERE event_id = $1', [event.id]);
  const states = Object.fromEntries(bookings.rows.map(({ id, status }) => [id, status]));
  assert.equal(states[paid.id], 'REFUND_PENDING');
  assert.equal(states[hold.id], 'CANCELLED');
  assert.equal((await pool.query('SELECT status FROM tickets WHERE booking_item_id = $1', [issuedItem.id])).rows[0].status, 'VOID');
  assert.deepEqual((await pool.query('SELECT reserved, sold FROM ticket_inventory WHERE ticket_type_id = $1', [ticket.id])).rows[0], { reserved: 0, sold: 1 });
  await request(`/events/${event.slug}`, 404);
  await request(`/events/${event.slug}/banner`, 404);
  assert.ok(!(await json('/events?status=ON_SALE', 200)).items.some(({ id }) => id === event.id));
});

test('an ended on-sale event can be completed', async () => {
  const slug = `ended-${suffix}`;
  const { rows: [ended] } = await pool.query(
    `INSERT INTO events (organizer_id, venue_id, category_id, title, slug, status, starts_at, ends_at)
     VALUES ($1, $2, $3, 'Ended event', $4, 'ON_SALE', $5, $6) RETURNING id`,
    [organizerId, venue.id, category.id, slug, minutes(-120), minutes(-60)],
  );
  assert.equal((await json(`${managementPath()}/${ended.id}/complete`, 200, { method: 'POST', user: owner })).status, 'COMPLETED');
  assert.equal((await json(`/events/${slug}`, 200)).status, 'COMPLETED');
});

test('cursor follows the same filtered order with tied times and a removed anchor', async () => {
  const prefix = `cursor-${suffix}`;
  await pool.query(`
    INSERT INTO events (organizer_id, venue_id, category_id, title, slug, status, starts_at, ends_at)
    SELECT $1, $2, $3, $4, $4 || '-' || n, 'PUBLISHED', $5, $6
    FROM generate_series(1, 3) n
  `, [organizerId, venue.id, category.id, prefix, minutes(90), minutes(120)]);
  const path = `/events?q=${prefix}&status=PUBLISHED&limit=1`;
  const legacy = await json(`/events?q=${prefix}&status=PUBLISHED`, 200);
  assert.equal(legacy.total, 3);
  const first = await json(`${path}&cursor=start`, 200);
  assert.ok(first.nextCursor);
  assert.equal(first.total, undefined);
  assert.equal(first.items[0].id, legacy.items[0].id);
  await pool.query('DELETE FROM events WHERE id = $1', [first.items[0].id]);
  const second = await json(`${path}&cursor=${first.nextCursor}`, 200);
  const third = await json(`${path}&cursor=${second.nextCursor}`, 200);
  assert.deepEqual([...second.items, ...third.items], legacy.items.slice(1));
  assert.equal(third.nextCursor, null);
  await request(`${path}&cursor=invalid`, 400);
  await request(`${path}&cursor=start&page=2`, 400);
});
