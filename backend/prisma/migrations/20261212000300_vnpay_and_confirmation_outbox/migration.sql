BEGIN;

ALTER TYPE "payment_status" ADD VALUE 'REVIEW_REQUIRED' AFTER 'FAILED';
CREATE TYPE "outbox_event_type" AS ENUM ('BOOKING_CONFIRMED');

ALTER TABLE "payments"
  ADD COLUMN "request_ip" VARCHAR(45),
  ADD COLUMN "response_code" VARCHAR(2),
  ADD COLUMN "transaction_status" VARCHAR(2);

CREATE TABLE "outbox_events" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "type" "outbox_event_type" NOT NULL,
  "booking_id" UUID NOT NULL,
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "processed_at" TIMESTAMPTZ(3),
  CONSTRAINT "outbox_events_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "outbox_events_booking_id_fkey" FOREIGN KEY ("booking_id")
    REFERENCES "bookings" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "outbox_events_type_booking_id_key" ON "outbox_events" ("type", "booking_id");
CREATE INDEX "outbox_events_type_processed_at_created_at_idx" ON "outbox_events" ("type", "processed_at", "created_at");
CREATE INDEX "outbox_events_booking_id_idx" ON "outbox_events" ("booking_id");

COMMIT;
