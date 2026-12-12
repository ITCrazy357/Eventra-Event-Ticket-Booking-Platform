BEGIN;
CREATE TABLE tickets (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 order_item_id uuid NOT NULL REFERENCES order_items(id), session_seat_id uuid REFERENCES session_seats(id), serial text NOT NULL UNIQUE, qr_token_hash text NOT NULL UNIQUE, status text NOT NULL DEFAULT 'VALID' CHECK(status IN ('VALID','CHECKED_IN','REFUND_PENDING','REFUNDED','VOID')),
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX tickets_order_item_id_idx ON tickets(order_item_id);
CREATE INDEX tickets_session_seat_id_idx ON tickets(session_seat_id);
CREATE UNIQUE INDEX active_ticket_seat ON tickets(session_seat_id) WHERE session_seat_id IS NOT NULL AND status IN ('VALID','CHECKED_IN','REFUND_PENDING');
COMMIT;
