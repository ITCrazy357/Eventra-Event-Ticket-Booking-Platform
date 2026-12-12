BEGIN;
CREATE TABLE users (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 email text NOT NULL UNIQUE, password_hash text NOT NULL, status text NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE','BLOCKED')), email_verified_at timestamptz,
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE roles (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 name text NOT NULL UNIQUE,
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE permissions (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 code text NOT NULL UNIQUE,
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE user_roles (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 user_id uuid NOT NULL REFERENCES users(id), role_id uuid NOT NULL REFERENCES roles(id), UNIQUE(user_id,role_id),
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX user_roles_user_id_idx ON user_roles(user_id);
CREATE INDEX user_roles_role_id_idx ON user_roles(role_id);
CREATE TABLE role_permissions (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 role_id uuid NOT NULL REFERENCES roles(id), permission_id uuid NOT NULL REFERENCES permissions(id), UNIQUE(role_id,permission_id),
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX role_permissions_role_id_idx ON role_permissions(role_id);
CREATE INDEX role_permissions_permission_id_idx ON role_permissions(permission_id);
CREATE TABLE refresh_tokens (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 user_id uuid NOT NULL REFERENCES users(id), token_hash text NOT NULL UNIQUE, expires_at timestamptz NOT NULL, revoked_at timestamptz,
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX refresh_tokens_user_id_idx ON refresh_tokens(user_id);
CREATE TABLE verification_tokens (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 user_id uuid NOT NULL REFERENCES users(id), token_hash text NOT NULL UNIQUE, purpose text NOT NULL CHECK(purpose IN ('VERIFY_EMAIL','RESET_PASSWORD')), expires_at timestamptz NOT NULL, used_at timestamptz,
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX verification_tokens_user_id_idx ON verification_tokens(user_id);
COMMIT;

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

BEGIN;
CREATE TABLE promotions (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 organization_id uuid NOT NULL REFERENCES organizations(id), event_id uuid REFERENCES events(id), code text NOT NULL, kind text NOT NULL CHECK(kind IN ('FIXED','PERCENT')), value bigint NOT NULL CHECK(value>0), max_uses int NOT NULL CHECK(max_uses>0), per_user_limit int NOT NULL DEFAULT 1 CHECK(per_user_limit>0), starts_at timestamptz NOT NULL, ends_at timestamptz NOT NULL, CHECK(ends_at>starts_at), CHECK(kind<>'PERCENT' OR value<=100), UNIQUE(organization_id,code),
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX promotions_organization_id_idx ON promotions(organization_id);
CREATE INDEX promotions_event_id_idx ON promotions(event_id);
CREATE TABLE orders (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 booking_id uuid NOT NULL UNIQUE REFERENCES bookings(id), user_id uuid NOT NULL REFERENCES users(id), status text NOT NULL DEFAULT 'PENDING' CHECK(status IN ('PENDING','PAID','CANCELLED','PARTIALLY_REFUNDED','REFUNDED')), currency char(3) NOT NULL, subtotal bigint NOT NULL CHECK(subtotal>=0), discount bigint NOT NULL DEFAULT 0 CHECK(discount>=0), total bigint NOT NULL CHECK(total>=0), CHECK(total=subtotal-discount),
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX orders_user_id_idx ON orders(user_id);
CREATE TABLE order_items (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 order_id uuid NOT NULL REFERENCES orders(id), ticket_type_id uuid NOT NULL REFERENCES ticket_types(id), quantity int NOT NULL CHECK(quantity>0), unit_price bigint NOT NULL CHECK(unit_price>=0), ticket_name text NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX order_items_order_id_idx ON order_items(order_id);
CREATE INDEX order_items_ticket_type_id_idx ON order_items(ticket_type_id);
CREATE TABLE promotion_redemptions (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 promotion_id uuid NOT NULL REFERENCES promotions(id), order_id uuid NOT NULL UNIQUE REFERENCES orders(id), user_id uuid NOT NULL REFERENCES users(id), status text NOT NULL CHECK(status IN ('RESERVED','USED','RELEASED')), discount bigint NOT NULL CHECK(discount>=0),
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX promotion_redemptions_promotion_id_idx ON promotion_redemptions(promotion_id);
CREATE INDEX promotion_redemptions_user_id_idx ON promotion_redemptions(user_id);
COMMIT;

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

BEGIN;
CREATE TABLE notifications (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 user_id uuid NOT NULL REFERENCES users(id), type text NOT NULL, title text NOT NULL, body text NOT NULL, read_at timestamptz,
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX notifications_user_id_idx ON notifications(user_id);
CREATE TABLE notification_deliveries (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 notification_id uuid NOT NULL REFERENCES notifications(id), channel text NOT NULL, status text NOT NULL, attempts int NOT NULL DEFAULT 0 CHECK(attempts>=0), sent_at timestamptz, UNIQUE(notification_id,channel),
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX notification_deliveries_notification_id_idx ON notification_deliveries(notification_id);
CREATE TABLE outbox_events (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 event_type text NOT NULL, aggregate_id uuid NOT NULL, payload jsonb NOT NULL, published_at timestamptz, attempts int NOT NULL DEFAULT 0, next_attempt_at timestamptz NOT NULL DEFAULT now(),
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX outbox_pending_idx ON outbox_events(next_attempt_at) WHERE published_at IS NULL;
COMMIT;

BEGIN;
CREATE TABLE audit_logs (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 actor_id uuid REFERENCES users(id), organization_id uuid REFERENCES organizations(id), action text NOT NULL, entity_type text NOT NULL, entity_id uuid, metadata jsonb,
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX audit_logs_actor_id_idx ON audit_logs(actor_id);
CREATE INDEX audit_logs_organization_id_idx ON audit_logs(organization_id);
CREATE TABLE event_daily_metrics (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 event_id uuid NOT NULL REFERENCES events(id), metric_date date NOT NULL, currency char(3) NOT NULL, tickets_sold int NOT NULL DEFAULT 0, gross_revenue bigint NOT NULL DEFAULT 0, refunded_amount bigint NOT NULL DEFAULT 0, UNIQUE(event_id,metric_date,currency),
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX event_daily_metrics_event_id_idx ON event_daily_metrics(event_id);
CREATE INDEX audit_entity_idx ON audit_logs(entity_type,entity_id,created_at DESC);
COMMIT;
