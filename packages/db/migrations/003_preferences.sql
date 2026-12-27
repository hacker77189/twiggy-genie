CREATE TABLE meal_preferences (
  user_id text PRIMARY KEY REFERENCES users ON DELETE CASCADE,
  enabled boolean NOT NULL DEFAULT true,
  remember_after timestamptz NOT NULL DEFAULT '-infinity'
);
CREATE INDEX delivered_by_owner ON orders(user_id,created_at DESC) WHERE status='DELIVERED';
