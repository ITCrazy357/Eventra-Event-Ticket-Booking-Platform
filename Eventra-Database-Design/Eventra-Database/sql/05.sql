BEGIN;
CREATE TABLE bookings (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 user_id uuid NOT NULL REFERENCES users(id), session_id uuid NOT NULL REFERENCES event_sessions(id), status text NOT NULL DEFAULT 'HELD' CHECK(status IN ('HELD','CONFIRMED','EXPIRED','CANCELLED')), expires_at timestamptz NOT NULL DEFAULT (now()+interval '10 minutes'), request_key text NOT NULL, UNIQUE(user_id,request_key),
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX bookings_user_id_idx ON bookings(user_id);
CREATE INDEX bookings_session_id_idx ON bookings(session_id);
CREATE TABLE booking_items (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 booking_id uuid NOT NULL REFERENCES bookings(id), ticket_type_id uuid NOT NULL REFERENCES ticket_types(id), quantity int NOT NULL CHECK(quantity>0), unit_price bigint NOT NULL CHECK(unit_price>=0), UNIQUE(booking_id,ticket_type_id),
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX booking_items_booking_id_idx ON booking_items(booking_id);
CREATE INDEX booking_items_ticket_type_id_idx ON booking_items(ticket_type_id);
CREATE TABLE booking_seats (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 booking_item_id uuid NOT NULL REFERENCES booking_items(id), session_seat_id uuid NOT NULL REFERENCES session_seats(id), released_at timestamptz, UNIQUE(booking_item_id,session_seat_id),
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX booking_seats_booking_item_id_idx ON booking_seats(booking_item_id);
CREATE INDEX booking_seats_session_seat_id_idx ON booking_seats(session_seat_id);
CREATE UNIQUE INDEX active_seat_hold ON booking_seats(session_seat_id) WHERE released_at IS NULL;
CREATE INDEX booking_expiry_idx ON bookings(expires_at) WHERE status='HELD';
CREATE INDEX booking_user_idx ON bookings(user_id,created_at DESC);
COMMIT;
