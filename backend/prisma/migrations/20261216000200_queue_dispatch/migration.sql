BEGIN;

ALTER TABLE "outbox_events" ADD COLUMN "dispatch_after" timestamptz(3) NOT NULL DEFAULT now();
CREATE INDEX "outbox_events_processed_at_dispatch_after_id_idx"
ON "outbox_events" ("processed_at", "dispatch_after", "id");

INSERT INTO "outbox_events" ("type", "booking_id", "available_at")
SELECT 'BOOKING_EXPIRY', "id", "expires_at" FROM "bookings" WHERE "status" = 'PENDING_PAYMENT'
ON CONFLICT ("type", "booking_id") DO NOTHING;

COMMIT;
