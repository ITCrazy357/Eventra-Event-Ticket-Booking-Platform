BEGIN;
CREATE TABLE refunds (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 payment_id uuid NOT NULL REFERENCES payments(id), requested_by uuid REFERENCES users(id), amount bigint NOT NULL CHECK(amount>0), reason text, status text NOT NULL CHECK(status IN ('REQUESTED','APPROVED','PROCESSING','SUCCEEDED','FAILED','REJECTED')), idempotency_key text NOT NULL UNIQUE, provider_refund_id text,
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX refunds_payment_id_idx ON refunds(payment_id);
CREATE INDEX refunds_requested_by_idx ON refunds(requested_by);
CREATE TABLE refund_items (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 refund_id uuid NOT NULL REFERENCES refunds(id), ticket_id uuid NOT NULL REFERENCES tickets(id), amount bigint NOT NULL CHECK(amount>=0), UNIQUE(refund_id,ticket_id),
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX refund_items_refund_id_idx ON refund_items(refund_id);
CREATE INDEX refund_items_ticket_id_idx ON refund_items(ticket_id);
COMMIT;
