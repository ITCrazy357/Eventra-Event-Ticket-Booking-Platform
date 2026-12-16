const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { randomBytes, randomUUID } = require('node:crypto');
const { once } = require('node:events');
const { join } = require('node:path');
const { NestFactory } = require('@nestjs/core');
const { JwtService } = require('@nestjs/jwt');
const { Pool } = require('pg');

const database = process.env.EVENTRA_TEST_DATABASE_URL;
assert.ok(database, 'Set EVENTRA_TEST_DATABASE_URL to a migrated and seeded local *_test database');
const url = new URL(database);
assert.ok(['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) && url.pathname.endsWith('_test'),
  'The load test requires a local database named *_test');
Object.assign(process.env, {
  DATABASE_URL: database,
  HOST: '127.0.0.1',
  REDIS_URL: process.env.REDIS_URL || 'redis://127.0.0.1:6380',
  AUTH_JWT_SECRET: randomBytes(32).toString('hex'),
  TICKET_QR_SECRET: randomBytes(32).toString('hex'),
});

const { AppModule } = require('../../dist/app.module');
const { configureApp } = require('../../dist/configure-app');
const CAPACITY = 100;
const BUYERS = 60;

async function createFixture(pool) {
  const runId = randomUUID();
  const ownerId = randomUUID();
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query(
      "INSERT INTO users (id, email, password_hash, email_verified_at) VALUES ($1, $2, 'load-test-only', now())",
      [ownerId, `owner-${runId}@eventra.test`],
    );
    await client.query("INSERT INTO user_roles (user_id, role_name) VALUES ($1, 'ORGANIZER')", [ownerId]);
    const { rows: buyers } = await client.query(`
      WITH buyers AS (
        INSERT INTO users (email, password_hash, email_verified_at)
        SELECT $1 || '-' || n || '@eventra.test', 'load-test-only', now() FROM generate_series(1, $2) n
        RETURNING id
      ), roles AS (
        INSERT INTO user_roles (user_id, role_name) SELECT id, 'CUSTOMER' FROM buyers
      )
      INSERT INTO refresh_tokens (user_id, token_hash, expires_at)
      SELECT id, gen_random_uuid()::text, now() + interval '1 hour' FROM buyers
      RETURNING user_id, family_id
    `, [runId, BUYERS]);
    const { rows: [event] } = await client.query(`
      WITH organizer AS (
        INSERT INTO organizers (owner_id, name, slug) VALUES ($1, 'Load test', $2) RETURNING id
      ), venue AS (
        INSERT INTO venues (organizer_id, name, address)
        SELECT id, 'Load test venue', 'Test address' FROM organizer RETURNING id, organizer_id
      )
      INSERT INTO events (organizer_id, venue_id, category_id, title, slug, status, starts_at, ends_at)
      SELECT venue.organizer_id, venue.id, categories.id, 'Booking load test', $2, 'ON_SALE',
             now() + interval '4 hours', now() + interval '5 hours'
      FROM venue CROSS JOIN categories WHERE categories.slug = 'music'
      RETURNING id`, [ownerId, runId]);
    assert.ok(event, 'Seed the test database before running the load test');
    const { rows: [ticket] } = await client.query(`
      INSERT INTO ticket_types (event_id, name, price, max_per_order, sale_starts_at, sale_ends_at)
      VALUES ($1, 'General admission', 100000, 1, now() - interval '1 hour', now() + interval '1 hour') RETURNING id`,
      [event.id]);
    await client.query('INSERT INTO ticket_inventory (ticket_type_id, capacity) VALUES ($1, $2)', [ticket.id, CAPACITY]);
    await client.query('COMMIT');
    return { buyers, eventId: event.id, ticketTypeId: ticket.id, runId };
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

async function verifyInventory(pool, { eventId, ticketTypeId }) {
  const { rows: [inventory] } = await pool.query(
    'SELECT capacity, reserved, sold FROM ticket_inventory WHERE ticket_type_id = $1', [ticketTypeId],
  );
  const { rows: [bookings] } = await pool.query(`
    SELECT count(DISTINCT b.id)::int AS bookings, count(i.id)::int AS items,
           count(DISTINCT b.id) FILTER (WHERE b.status = 'PENDING_PAYMENT')::int AS pending,
           count(i.id) FILTER (WHERE i.ticket_type_id = $2 AND i.quantity = 1)::int AS valid_items
    FROM bookings b LEFT JOIN booking_items i ON i.booking_id = b.id WHERE b.event_id = $1`,
    [eventId, ticketTypeId]);
  console.log('PostgreSQL:', { ...inventory, ...bookings });
  assert.deepEqual(inventory, { capacity: CAPACITY, reserved: CAPACITY, sold: 0 });
  assert.deepEqual(bookings, { bookings: CAPACITY, items: CAPACITY, pending: CAPACITY, valid_items: CAPACITY });
}

async function main() {
  const pool = new Pool({ connectionString: database });
  let app;
  try {
    const fixture = await createFixture(pool);
    app = await NestFactory.create(AppModule, { logger: ['error', 'warn'], abortOnError: false });
    configureApp(app);
    await app.listen(0, '127.0.0.1');
    const baseUrl = `${await app.getUrl()}/api/v1`;
    const jwt = app.get(JwtService);
    const tokens = await Promise.all(fixture.buyers.map(({ user_id, family_id }) =>
      jwt.signAsync({ sub: user_id, sid: family_id })));

    const k6 = spawn('k6', ['run', '--quiet', join(__dirname, 'bookings.k6.js')], {
      stdio: 'inherit',
      env: { ...process.env, BOOKING_LOAD_URL: baseUrl, BOOKING_LOAD_TOKENS: JSON.stringify(tokens),
        BOOKING_LOAD_EVENT: fixture.eventId, BOOKING_LOAD_TICKET: fixture.ticketTypeId, BOOKING_LOAD_RUN: fixture.runId },
    });
    const [code] = await once(k6, 'close');
    await verifyInventory(pool, fixture);
    assert.equal(code, 0, 'k6 thresholds failed');
  } finally {
    try { await app?.close(); } finally { await pool.end(); }
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
