const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { setTimeout: delay } = require('node:timers/promises');
const { NestFactory } = require('@nestjs/core');

async function createExpiryBatch(pool, count) {
  const { rows: [ticket] } = await pool.query(`
    WITH event AS (
      SELECT id, starts_at FROM events WHERE slug = 'catalog-event-2'
    ), buyer AS (
      INSERT INTO users (email, password_hash) VALUES ($1, 'benchmark-fixture') RETURNING id
    ), ticket AS (
      INSERT INTO ticket_types (event_id, name, price, sale_starts_at, sale_ends_at)
      SELECT event.id, 'Benchmark expiry ' || buyer.id, 100000, starts_at - interval '2 hours',
             starts_at - interval '1 hour' FROM event CROSS JOIN buyer
      RETURNING id, event_id
    ), inventory AS (
      INSERT INTO ticket_inventory (ticket_type_id, capacity, reserved)
      SELECT id, $2, $2 FROM ticket
    ), bookings AS (
      INSERT INTO bookings (user_id, event_id, request_key, total_amount, created_at, expires_at)
      SELECT buyer.id, ticket.event_id, n::text, 100000, now() - interval '10 minutes', now()
      FROM buyer CROSS JOIN ticket CROSS JOIN generate_series(1, $2) n
      RETURNING id, event_id, expires_at
    ), items AS (
      INSERT INTO booking_items (booking_id, event_id, ticket_type_id, quantity, unit_price)
      SELECT bookings.id, bookings.event_id, ticket.id, 1, 100000 FROM bookings CROSS JOIN ticket
    ), outbox AS (
      INSERT INTO outbox_events (type, booking_id, available_at)
      SELECT 'BOOKING_EXPIRY', id, expires_at FROM bookings
    )
    SELECT id FROM ticket
  `, [`${randomUUID()}@eventra.test`, count]);
  assert.ok(ticket, 'The queue benchmark requires the catalog fixture');
  return ticket.id;
}

async function runExpiryBatch(pool, count, offlineMs) {
  const { WorkerModule } = require('../../dist/queue/worker.module');
  const { QueueWorkerService } = require('../../dist/queue/queue-worker.service');
  const app = await NestFactory.createApplicationContext(WorkerModule, { logger: ['warn', 'error'], abortOnError: false });
  const worker = app.get(QueueWorkerService);
  try {
    if (!offlineMs) {
      worker.start();
      await delay(1_300);
    }
    const ticketId = await createExpiryBatch(pool, count);
    if (offlineMs) {
      await delay(offlineMs);
      worker.start();
    }
    const deadline = performance.now() + 45_000;
    while (performance.now() < deadline) {
      const { rows: jobs } = await pool.query(`
        SELECT e.available_at, e.processed_at, b.status,
               (1000 * extract(epoch FROM e.processed_at - e.available_at))::double precision AS delay_ms
        FROM booking_items i JOIN bookings b ON b.id = i.booking_id
        JOIN outbox_events e ON e.booking_id = b.id AND e.type = 'BOOKING_EXPIRY'
        WHERE i.ticket_type_id = $1 ORDER BY e.processed_at
      `, [ticketId]);
      assert.equal(jobs.length, count);
      if (jobs.every((job) => job.processed_at)) {
        const { rows: [inventory] } = await pool.query(
          'SELECT capacity, reserved, sold FROM ticket_inventory WHERE ticket_type_id = $1', [ticketId],
        );
        assert.deepEqual(inventory, { capacity: count, reserved: 0, sold: 0 });
        assert.ok(jobs.every((job) => job.status === 'EXPIRED'));
        return { count, offlineMs, inventory, jobs };
      }
      await delay(200);
    }
    throw new Error(`Expiry benchmark did not drain all ${count} jobs in 45 seconds`);
  } finally {
    try { await worker.close(); } finally { await app.close(); }
  }
}

module.exports = { runExpiryBatch };
