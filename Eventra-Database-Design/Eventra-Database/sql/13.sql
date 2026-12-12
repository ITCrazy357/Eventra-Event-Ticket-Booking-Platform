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
