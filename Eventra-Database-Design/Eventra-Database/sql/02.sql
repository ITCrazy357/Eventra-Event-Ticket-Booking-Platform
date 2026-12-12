BEGIN;
CREATE TABLE organizations (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 name text NOT NULL, slug text NOT NULL UNIQUE, owner_id uuid NOT NULL REFERENCES users(id),
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX organizations_owner_id_idx ON organizations(owner_id);
CREATE TABLE organization_members (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 organization_id uuid NOT NULL REFERENCES organizations(id), user_id uuid NOT NULL REFERENCES users(id), role text NOT NULL CHECK(role IN ('OWNER','MANAGER','STAFF')), UNIQUE(organization_id,user_id),
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX organization_members_organization_id_idx ON organization_members(organization_id);
CREATE INDEX organization_members_user_id_idx ON organization_members(user_id);
CREATE TABLE venues (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 organization_id uuid NOT NULL REFERENCES organizations(id), name text NOT NULL, address text NOT NULL, timezone text NOT NULL DEFAULT 'Asia/Ho_Chi_Minh',
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX venues_organization_id_idx ON venues(organization_id);
CREATE TABLE venue_sections (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 venue_id uuid NOT NULL REFERENCES venues(id), name text NOT NULL, UNIQUE(venue_id,name),
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX venue_sections_venue_id_idx ON venue_sections(venue_id);
CREATE TABLE seats (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 section_id uuid NOT NULL REFERENCES venue_sections(id), row_label text NOT NULL, seat_number text NOT NULL, UNIQUE(section_id,row_label,seat_number),
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX seats_section_id_idx ON seats(section_id);
COMMIT;
