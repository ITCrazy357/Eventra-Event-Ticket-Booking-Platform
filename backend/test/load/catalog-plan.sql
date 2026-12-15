\set ON_ERROR_STOP on

EXPLAIN (ANALYZE, BUFFERS)
SELECT id, starts_at FROM events WHERE status IN ('PUBLISHED', 'ON_SALE', 'COMPLETED')
ORDER BY starts_at, id LIMIT 20;

EXPLAIN (ANALYZE, BUFFERS)
SELECT id, starts_at FROM events WHERE status IN ('PUBLISHED', 'ON_SALE', 'COMPLETED')
ORDER BY starts_at, id LIMIT 20 OFFSET 39980;

SELECT id AS anchor_id, starts_at AS anchor_time
FROM events WHERE status IN ('PUBLISHED', 'ON_SALE', 'COMPLETED')
ORDER BY starts_at, id LIMIT 1 OFFSET 39979
\gset

EXPLAIN (ANALYZE, BUFFERS)
SELECT id, starts_at FROM events
WHERE status IN ('PUBLISHED', 'ON_SALE', 'COMPLETED')
  AND starts_at >= :'anchor_time'
  AND (starts_at > :'anchor_time' OR (starts_at = :'anchor_time' AND id > :'anchor_id'))
ORDER BY starts_at, id LIMIT 21;
