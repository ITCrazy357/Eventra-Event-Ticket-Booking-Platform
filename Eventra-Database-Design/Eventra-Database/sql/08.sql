BEGIN;
CREATE TABLE payments (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 order_id uuid NOT NULL REFERENCES orders(id), provider text NOT NULL, provider_payment_id text, idempotency_key text NOT NULL UNIQUE, amount bigint NOT NULL CHECK(amount>=0), currency char(3) NOT NULL, status text NOT NULL CHECK(status IN ('PENDING','SUCCEEDED','FAILED','LATE_SUCCESS')), paid_at timestamptz, UNIQUE(provider,provider_payment_id),
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX payments_order_id_idx ON payments(order_id);
CREATE TABLE payment_webhooks (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 provider text NOT NULL, provider_event_id text NOT NULL, payload jsonb NOT NULL, status text NOT NULL DEFAULT 'PENDING' CHECK(status IN ('PENDING','PROCESSED','FAILED')), processed_at timestamptz, UNIQUE(provider,provider_event_id),
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX one_applied_payment ON payments(order_id) WHERE status='SUCCEEDED';
COMMIT;
