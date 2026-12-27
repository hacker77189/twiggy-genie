ALTER TABLE access_tokens ADD COLUMN id uuid NOT NULL DEFAULT gen_random_uuid() UNIQUE;
CREATE INDEX access_tokens_owner ON access_tokens(user_id,expires_at);
CREATE INDEX sessions_owner ON sessions(user_id);
CREATE INDEX accounts_owner ON accounts(user_id);
CREATE INDEX verifications_by_identifier ON verifications(identifier);

-- Keep old destinations for preview references while allowing an address to be retired.
ALTER TABLE addresses ADD COLUMN archived_at timestamptz;
CREATE INDEX active_addresses ON addresses(user_id,city) WHERE archived_at IS NULL;

-- Better Auth and the evaluation API both create users. Keep cart creation atomic for either.
CREATE FUNCTION create_personal_cart() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO carts(user_id) VALUES(NEW.id);
  RETURN NEW;
END;
$$;
CREATE TRIGGER personal_cart_after_signup AFTER INSERT ON users
FOR EACH ROW EXECUTE FUNCTION create_personal_cart();

INSERT INTO carts(user_id) SELECT id FROM users ON CONFLICT DO NOTHING;
