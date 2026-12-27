ALTER TABLE memberships ADD COLUMN member_key uuid NOT NULL DEFAULT gen_random_uuid() UNIQUE;
ALTER TABLE invites ADD COLUMN id uuid NOT NULL DEFAULT gen_random_uuid() UNIQUE;
CREATE INDEX invite_room ON invites(group_id) WHERE used_at IS NULL AND revoked_at IS NULL;
CREATE INDEX member_rooms ON memberships(user_id);
