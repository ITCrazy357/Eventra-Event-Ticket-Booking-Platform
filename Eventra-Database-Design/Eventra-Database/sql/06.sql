BEGIN;
CREATE TABLE waiting_room_entries (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 session_id uuid NOT NULL REFERENCES event_sessions(id), user_id uuid NOT NULL REFERENCES users(id), status text NOT NULL CHECK(status IN ('WAITING','ADMITTED','EXPIRED','USED')), admitted_at timestamptz, expires_at timestamptz, admission_token_hash text UNIQUE,
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX waiting_room_entries_session_id_idx ON waiting_room_entries(session_id);
CREATE INDEX waiting_room_entries_user_id_idx ON waiting_room_entries(user_id);
CREATE UNIQUE INDEX waiting_active_user ON waiting_room_entries(session_id,user_id) WHERE status IN ('WAITING','ADMITTED');
COMMIT;
