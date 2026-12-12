BEGIN;

ALTER TYPE "outbox_event_type" ADD VALUE 'TICKETS_EMAIL';
ALTER TABLE "outbox_events" ADD COLUMN "available_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;
CREATE INDEX "outbox_events_type_processed_at_available_at_idx" ON "outbox_events" ("type", "processed_at", "available_at");
DROP INDEX "outbox_events_type_processed_at_created_at_idx";

CREATE TABLE "event_staff" (
  "event_id" UUID NOT NULL,
  "user_id" UUID NOT NULL,
  CONSTRAINT "event_staff_pkey" PRIMARY KEY ("event_id", "user_id"),
  CONSTRAINT "event_staff_event_id_fkey" FOREIGN KEY ("event_id") REFERENCES "events" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "event_staff_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "event_staff_user_id_idx" ON "event_staff" ("user_id");

COMMIT;
