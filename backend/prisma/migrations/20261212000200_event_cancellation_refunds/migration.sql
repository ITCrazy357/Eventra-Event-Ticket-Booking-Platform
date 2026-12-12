BEGIN;

CREATE TYPE "refund_request_status" AS ENUM ('PENDING', 'PROCESSING', 'SUCCEEDED', 'FAILED');

CREATE TABLE "refund_requests" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "payment_id" UUID NOT NULL,
    "amount" BIGINT NOT NULL,
    "reason" TEXT NOT NULL,
    "status" "refund_request_status" NOT NULL DEFAULT 'PENDING',
    "requested_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "refund_requests_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "refund_requests_amount_check" CHECK ("amount" > 0),
    CONSTRAINT "refund_requests_payment_id_fkey" FOREIGN KEY ("payment_id")
        REFERENCES "payments" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "refund_requests_payment_id_key" ON "refund_requests" ("payment_id");
CREATE INDEX "refund_requests_status_requested_at_idx" ON "refund_requests" ("status", "requested_at");

COMMIT;
