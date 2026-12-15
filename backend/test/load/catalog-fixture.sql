\set ON_ERROR_STOP on

BEGIN;

-- Run only on a fresh, migrated and seeded database reserved for this benchmark.
DO $$
BEGIN
  IF current_database() NOT LIKE '%\_test' OR EXISTS (SELECT 1 FROM events) THEN
    RAISE EXCEPTION 'Use an empty *_test database';
  END IF;
END
$$;

WITH owner AS (
  INSERT INTO users (email, password_hash) VALUES ('catalog-load@eventra.test', 'fixture') RETURNING id
), organizer AS (
  INSERT INTO organizers (owner_id, name, slug)
  SELECT id, 'Catalog load test', 'catalog-load' FROM owner RETURNING id
), venue AS (
  INSERT INTO venues (organizer_id, name, address)
  SELECT id, 'Test venue', 'Test address' FROM organizer RETURNING id, organizer_id
), categories_by_position AS (
  SELECT id, row_number() OVER (ORDER BY slug) AS position FROM categories
  WHERE slug IN ('conferences', 'music', 'sports', 'workshops')
)
INSERT INTO events (organizer_id, venue_id, category_id, title, slug, status, starts_at, ends_at)
SELECT v.organizer_id, v.id, c.id, 'Catalog event ' || n, 'catalog-event-' || n,
       (ARRAY['DRAFT', 'PUBLISHED', 'ON_SALE', 'COMPLETED', 'CANCELLED'])[1 + (n % 5)]::event_status,
       TIMESTAMPTZ '2030-01-01 00:00:00+00' + (n / 5) * INTERVAL '1 hour',
       TIMESTAMPTZ '2030-01-01 02:00:00+00' + (n / 5) * INTERVAL '1 hour'
FROM generate_series(1, 100000) AS n
JOIN categories_by_position c ON c.position = 1 + (n % 4)
CROSS JOIN venue v;

COMMIT;
ANALYZE events;
