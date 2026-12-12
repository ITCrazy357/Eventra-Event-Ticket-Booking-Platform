BEGIN;
CREATE TABLE categories (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 name text NOT NULL UNIQUE, slug text NOT NULL UNIQUE,
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE events (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 organization_id uuid NOT NULL REFERENCES organizations(id), venue_id uuid NOT NULL REFERENCES venues(id), category_id uuid REFERENCES categories(id), title text NOT NULL, slug text NOT NULL UNIQUE, description text, status text NOT NULL DEFAULT 'DRAFT' CHECK(status IN ('DRAFT','PENDING','PUBLISHED','REJECTED','CANCELLED','COMPLETED')), banner_key text,
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX events_organization_id_idx ON events(organization_id);
CREATE INDEX events_venue_id_idx ON events(venue_id);
CREATE INDEX events_category_id_idx ON events(category_id);
CREATE TABLE event_sessions (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 event_id uuid NOT NULL REFERENCES events(id), starts_at timestamptz NOT NULL, ends_at timestamptz NOT NULL, CHECK(ends_at > starts_at),
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX event_sessions_event_id_idx ON event_sessions(event_id);
CREATE TABLE event_reviews (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 event_id uuid NOT NULL REFERENCES events(id), reviewer_id uuid NOT NULL REFERENCES users(id), decision text NOT NULL CHECK(decision IN ('APPROVED','REJECTED')), reason text,
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX event_reviews_event_id_idx ON event_reviews(event_id);
CREATE INDEX event_reviews_reviewer_id_idx ON event_reviews(reviewer_id);
CREATE INDEX events_status_category_idx ON events(status,category_id);
CREATE INDEX sessions_start_idx ON event_sessions(starts_at);
COMMIT;
