BEGIN;
CREATE TABLE check_ins (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 ticket_id uuid NOT NULL UNIQUE REFERENCES tickets(id), staff_id uuid NOT NULL REFERENCES users(id), checked_in_at timestamptz NOT NULL DEFAULT now(), device_id text,
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX check_ins_staff_id_idx ON check_ins(staff_id);
CREATE TABLE check_in_attempts (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 ticket_id uuid REFERENCES tickets(id), staff_id uuid NOT NULL REFERENCES users(id), result text NOT NULL, device_id text,
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX check_in_attempts_ticket_id_idx ON check_in_attempts(ticket_id);
CREATE INDEX check_in_attempts_staff_id_idx ON check_in_attempts(staff_id);
COMMIT;
