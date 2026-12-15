BEGIN;

CREATE INDEX "events_starts_at_id_idx" ON "events" ("starts_at", "id");

CREATE TABLE "catalog_cache_revision" (
    "id" integer PRIMARY KEY CHECK ("id" = 1),
    "revision" uuid NOT NULL
);

INSERT INTO "catalog_cache_revision" ("id", "revision") VALUES (1, gen_random_uuid());

CREATE FUNCTION refresh_catalog_cache_revision() RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
    UPDATE "catalog_cache_revision" SET "revision" = gen_random_uuid() WHERE "id" = 1;
    RETURN NULL;
END;
$$;

CREATE TRIGGER events_catalog_revision
AFTER INSERT OR UPDATE OR DELETE OR TRUNCATE ON "events"
FOR EACH STATEMENT EXECUTE FUNCTION refresh_catalog_cache_revision();

CREATE TRIGGER venues_catalog_revision
AFTER INSERT OR UPDATE OR DELETE OR TRUNCATE ON "venues"
FOR EACH STATEMENT EXECUTE FUNCTION refresh_catalog_cache_revision();

CREATE TRIGGER categories_catalog_revision
AFTER INSERT OR UPDATE OR DELETE OR TRUNCATE ON "categories"
FOR EACH STATEMENT EXECUTE FUNCTION refresh_catalog_cache_revision();

CREATE TRIGGER organizers_catalog_revision
AFTER INSERT OR UPDATE OR DELETE OR TRUNCATE ON "organizers"
FOR EACH STATEMENT EXECUTE FUNCTION refresh_catalog_cache_revision();

COMMIT;
