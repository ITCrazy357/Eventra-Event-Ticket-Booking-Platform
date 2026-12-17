WITH customer AS (
  INSERT INTO users (email, password_hash, email_verified_at)
  VALUES ('deploy-smoke@eventra.test', 'test-fixture', now())
  RETURNING id
), organizer AS (
  INSERT INTO organizers (owner_id, name, slug)
  SELECT id, 'Deploy smoke organizer', 'deploy-smoke-organizer' FROM customer
  RETURNING id
), venue AS (
  INSERT INTO venues (organizer_id, name, address)
  SELECT id, 'Deploy smoke venue', 'Fixture address' FROM organizer
  RETURNING id, organizer_id
), event AS (
  INSERT INTO events (organizer_id, venue_id, category_id, title, slug, status, starts_at, ends_at)
  SELECT venue.organizer_id, venue.id, categories.id, 'Deploy smoke event', 'deploy-smoke-event',
         'ON_SALE', now() + interval '1 hour', now() + interval '2 hours'
  FROM venue CROSS JOIN categories WHERE categories.slug = 'music' RETURNING id
), ticket AS (
  INSERT INTO ticket_types (event_id, name, price, sale_starts_at, sale_ends_at)
  SELECT id, 'General', 100000, now() - interval '1 hour', now() + interval '30 minutes'
  FROM event RETURNING id, event_id
), inventory AS (
  INSERT INTO ticket_inventory (ticket_type_id, capacity, reserved)
  SELECT id, 1, 1 FROM ticket
), booking AS (
  INSERT INTO bookings (user_id, event_id, request_key, total_amount, created_at, expires_at)
  SELECT customer.id, event.id, 'deploy-smoke', 100000,
         now() - interval '10 minutes 1 second', now() - interval '1 second'
  FROM customer CROSS JOIN event RETURNING id, event_id, expires_at
), item AS (
  INSERT INTO booking_items (booking_id, event_id, ticket_type_id, quantity, unit_price)
  SELECT booking.id, booking.event_id, ticket.id, 1, 100000 FROM booking CROSS JOIN ticket
)
INSERT INTO outbox_events (type, booking_id, available_at)
SELECT 'BOOKING_EXPIRY', id, expires_at FROM booking;
