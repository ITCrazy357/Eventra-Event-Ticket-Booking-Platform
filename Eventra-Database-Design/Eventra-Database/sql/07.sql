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
