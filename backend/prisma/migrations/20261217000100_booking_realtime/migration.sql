BEGIN;

CREATE INDEX "bookings_user_id_event_id_status_expires_at_idx"
ON "bookings" ("user_id", "event_id", "status", "expires_at");

CREATE FUNCTION notify_booking_status() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  previous_status booking_status;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF OLD.status = NEW.status THEN RETURN NULL; END IF;
    previous_status := OLD.status;
  END IF;

  INSERT INTO audit_logs (actor_id, action, entity_type, entity_id, metadata)
  VALUES (
    CASE WHEN TG_OP = 'INSERT' THEN NEW.user_id END,
    CASE WHEN TG_OP = 'INSERT' THEN 'booking.created' ELSE 'booking.status_changed' END,
    'booking', NEW.id, jsonb_build_object('previousStatus', previous_status, 'status', NEW.status)
  );

  PERFORM pg_notify('eventra_booking_changed', json_build_object(
    'changeId', gen_random_uuid(), 'userId', NEW.user_id, 'bookingId', NEW.id, 'status', NEW.status
  )::text);
  RETURN NULL;
END;
$$;

CREATE TRIGGER booking_status_changed AFTER INSERT OR UPDATE OF status ON bookings
FOR EACH ROW EXECUTE FUNCTION notify_booking_status();

CREATE FUNCTION notify_realtime_auth_change() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_TABLE_NAME = 'users' THEN
    PERFORM pg_notify('eventra_realtime_user_changed', NEW.id::text);
  ELSE
    PERFORM pg_notify('eventra_realtime_session_changed', NEW.family_id::text);
  END IF;
  RETURN NULL;
END;
$$;

CREATE TRIGGER realtime_session_revoked AFTER UPDATE OF revoked_at ON refresh_tokens
FOR EACH ROW WHEN (OLD.revoked_at IS NULL AND NEW.revoked_at IS NOT NULL)
EXECUTE FUNCTION notify_realtime_auth_change();

CREATE TRIGGER realtime_user_changed AFTER UPDATE OF status, email_verified_at ON users
FOR EACH ROW WHEN (OLD.status IS DISTINCT FROM NEW.status OR OLD.email_verified_at IS DISTINCT FROM NEW.email_verified_at)
EXECUTE FUNCTION notify_realtime_auth_change();

COMMIT;
