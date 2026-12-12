const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const { randomUUID } = require('node:crypto');
const { after, test } = require('node:test');
const { Pool } = require('pg');

const connectionString = process.env.EVENTRA_TEST_DATABASE_URL;
assert.ok(connectionString, 'Set EVENTRA_TEST_DATABASE_URL to the migrated test database');

const pool = new Pool({ connectionString });
after(() => pool.end());

function runSeed() {
  const result = spawnSync(process.execPath, ['dist/database/seed.js'], {
    env: { ...process.env, DATABASE_URL: connectionString },
    encoding: 'utf8',
    timeout: 15_000,
  });
  assert.equal(result.error, undefined);
  assert.equal(result.status, 0, result.stderr);
  return result.stdout;
}

test('seed creates reference rows and reruns without changing their identity', async () => {
  runSeed();
  const roles = await pool.query('SELECT name::text FROM roles ORDER BY name::text');
  const categories = await pool.query('SELECT id, slug FROM categories ORDER BY slug');

  assert.deepEqual(roles.rows.map(({ name }) => name), ['ADMIN', 'CUSTOMER', 'ORGANIZER', 'STAFF']);
  for (const slug of ['conferences', 'music', 'sports', 'workshops']) {
    assert.ok(categories.rows.some((category) => category.slug === slug));
  }

  assert.match(runSeed(), /Added 0 roles and 0 categories/);
  assert.deepEqual((await pool.query('SELECT id, slug FROM categories ORDER BY slug')).rows, categories.rows);
});

async function createFixture(client) {
  const suffix = randomUUID();
  const user = await client.query(
    'INSERT INTO users (email, password_hash) VALUES ($1, $2) RETURNING id',
    [`${suffix}@phase2.invalid`, 'integration-test'],
  );
  const userId = user.rows[0].id;
  const organizer = await client.query(
    'INSERT INTO organizers (owner_id, name, slug) VALUES ($1, $2, $3) RETURNING id',
    [userId, 'Integration Test', suffix],
  );
  const organizerId = organizer.rows[0].id;
  const venue = await client.query(
    'INSERT INTO venues (organizer_id, name, address) VALUES ($1, $2, $3) RETURNING id',
    [organizerId, 'Test Venue', 'Test Address'],
  );
  const category = await client.query("SELECT id FROM categories WHERE slug = 'music'");
  const events = await client.query(
    `INSERT INTO events (organizer_id, venue_id, category_id, title, slug, starts_at, ends_at)
     VALUES ($1, $2, $3, 'First Event', $4, now() + interval '1 day', now() + interval '2 days'),
            ($1, $2, $3, 'Second Event', $5, now() + interval '1 day', now() + interval '2 days')
     RETURNING id`,
    [organizerId, venue.rows[0].id, category.rows[0].id, `first-${suffix}`, `second-${suffix}`],
  );
  const [eventId, otherEventId] = events.rows.map(({ id }) => id);
  const types = await client.query(
    `INSERT INTO ticket_types (event_id, name, price, sale_starts_at, sale_ends_at)
     VALUES ($1, 'Standard', 100000, now(), now() + interval '1 day'),
            ($2, 'Standard', 100000, now(), now() + interval '1 day')
     RETURNING id`,
    [eventId, otherEventId],
  );
  const [ticketTypeId, otherTicketTypeId] = types.rows.map(({ id }) => id);
  await client.query('INSERT INTO ticket_inventory (ticket_type_id, capacity) VALUES ($1, 10)', [ticketTypeId]);

  return { userId, eventId, ticketTypeId, otherTicketTypeId };
}

async function rejectStatement(client, sql, values, code, constraint) {
  await client.query('SAVEPOINT expected_failure');
  try {
    await assert.rejects(client.query(sql, values), { code, constraint });
  } finally {
    await client.query('ROLLBACK TO SAVEPOINT expected_failure');
    await client.query('RELEASE SAVEPOINT expected_failure');
  }
}

test('PostgreSQL enforces the MVP invariants', async (t) => {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const { userId, eventId, ticketTypeId, otherTicketTypeId } = await createFixture(client);
    const { rows: [booking] } = await client.query(
      `INSERT INTO bookings (user_id, event_id, request_key, total_amount) VALUES ($1, $2, 'one', 200000)
       RETURNING id, status, extract(epoch FROM expires_at - created_at)::int AS hold_seconds`,
      [userId, eventId],
    );
    const addItem = `INSERT INTO booking_items (booking_id, event_id, ticket_type_id, quantity, unit_price)
                     VALUES ($1, $2, $3, 2, 100000) RETURNING id`;
    const { rows: [item] } = await client.query(addItem, [booking.id, eventId, ticketTypeId]);

    await t.test('stock stays nonnegative and cannot exceed capacity', async () => {
      await rejectStatement(client, 'UPDATE ticket_inventory SET capacity = -1 WHERE ticket_type_id = $1',
        [ticketTypeId], '23514', 'ticket_inventory_balance_check');
      await rejectStatement(client, 'UPDATE ticket_inventory SET reserved = -1 WHERE ticket_type_id = $1',
        [ticketTypeId], '23514', 'ticket_inventory_balance_check');
      await rejectStatement(client, 'UPDATE ticket_inventory SET sold = -1 WHERE ticket_type_id = $1',
        [ticketTypeId], '23514', 'ticket_inventory_balance_check');
      await rejectStatement(client, 'UPDATE ticket_inventory SET reserved = 8, sold = 3 WHERE ticket_type_id = $1',
        [ticketTypeId], '23514', 'ticket_inventory_balance_check');
      const { rows: [stock] } = await client.query(
        'UPDATE ticket_inventory SET reserved = 8, sold = 2 WHERE ticket_type_id = $1 RETURNING capacity - reserved - sold AS available',
        [ticketTypeId],
      );
      assert.equal(stock.available, 0);
    });

    await t.test('booking defaults to a ten-minute hold and retains its original price', async () => {
      assert.equal(booking.status, 'PENDING_PAYMENT');
      assert.equal(booking.hold_seconds, 600);
      await rejectStatement(client, "UPDATE bookings SET expires_at = created_at + interval '11 minutes' WHERE id = $1",
        [booking.id], '23514', 'bookings_hold_duration_check');
      await client.query('UPDATE ticket_types SET price = 180000 WHERE id = $1', [ticketTypeId]);
      const row = await client.query('SELECT unit_price FROM booking_items WHERE id = $1', [item.id]);
      assert.equal(row.rows[0].unit_price, '100000');
    });

    await t.test('booking items must belong to the same event and have a valid price and quantity', async () => {
      await rejectStatement(client, addItem, [booking.id, eventId, otherTicketTypeId],
        '23503', 'booking_items_ticket_type_id_event_id_fkey');
      await rejectStatement(client, 'UPDATE booking_items SET quantity = 0 WHERE id = $1',
        [item.id], '23514', 'booking_items_quantity_price_check');
      await rejectStatement(client, 'UPDATE booking_items SET unit_price = -1 WHERE id = $1',
        [item.id], '23514', 'booking_items_quantity_price_check');
    });

    await t.test('only one payment is applied while late payments remain recordable', async () => {
      const payment = `INSERT INTO payments (booking_id, provider, merchant_reference, provider_payment_id,
                         amount, status, paid_at, applied_at)
                       VALUES ($1, 'TEST', $2, $2, 200000, $3, now(), $4)`;
      const ref = randomUUID();
      const appliedAt = new Date();
      await client.query(payment, [booking.id, `${ref}-1`, 'SUCCESS', appliedAt]);
      await rejectStatement(client, payment, [booking.id, `${ref}-2`, 'SUCCESS', appliedAt],
        '23505', 'payments_one_applied_per_booking');
      await client.query(payment, [booking.id, `${ref}-3`, 'LATE_SUCCESS', null]);
    });

    await t.test('the same ticket cannot be checked in twice', async () => {
      const ticket = await client.query(
        'INSERT INTO tickets (booking_item_id, sequence, qr_token_hash) VALUES ($1, 1, $2) RETURNING id',
        [item.id, randomUUID()],
      );
      const checkIn = 'INSERT INTO check_ins (ticket_id, staff_id) VALUES ($1, $2)';
      const values = [ticket.rows[0].id, userId];
      await client.query(checkIn, values);
      await rejectStatement(client, checkIn, values, '23505', 'check_ins_pkey');
    });
  } finally {
    try {
      await client.query('ROLLBACK');
    } finally {
      client.release();
    }
  }
});
