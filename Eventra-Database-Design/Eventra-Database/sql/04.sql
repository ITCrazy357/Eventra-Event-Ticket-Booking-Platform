BEGIN;
CREATE TABLE ticket_types (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 session_id uuid NOT NULL REFERENCES event_sessions(id), name text NOT NULL, price bigint NOT NULL CHECK(price>=0), currency char(3) NOT NULL DEFAULT 'VND', seating_mode text NOT NULL CHECK(seating_mode IN ('GENERAL','ASSIGNED')), sale_starts_at timestamptz NOT NULL, sale_ends_at timestamptz NOT NULL, max_per_order int NOT NULL DEFAULT 4 CHECK(max_per_order>0), CHECK(sale_ends_at>sale_starts_at), UNIQUE(session_id,name),
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ticket_types_session_id_idx ON ticket_types(session_id);
CREATE TABLE ticket_inventory (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 ticket_type_id uuid NOT NULL UNIQUE REFERENCES ticket_types(id), capacity int NOT NULL CHECK(capacity>=0), held int NOT NULL DEFAULT 0 CHECK(held>=0), sold int NOT NULL DEFAULT 0 CHECK(sold>=0), CHECK(held+sold<=capacity),
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE session_seats (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 session_id uuid NOT NULL REFERENCES event_sessions(id), seat_id uuid NOT NULL REFERENCES seats(id), ticket_type_id uuid NOT NULL REFERENCES ticket_types(id), status text NOT NULL DEFAULT 'AVAILABLE' CHECK(status IN ('AVAILABLE','HELD','SOLD','BLOCKED')), UNIQUE(session_id,seat_id),
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX session_seats_session_id_idx ON session_seats(session_id);
CREATE INDEX session_seats_seat_id_idx ON session_seats(seat_id);
CREATE INDEX session_seats_ticket_type_id_idx ON session_seats(ticket_type_id);
COMMIT;
