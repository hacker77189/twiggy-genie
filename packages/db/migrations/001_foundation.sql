CREATE TYPE city_name AS ENUM ('Bengaluru','Mumbai','Delhi','Hyderabad','Chennai','Pune');
CREATE TYPE diet AS ENUM ('veg','jain','eggetarian','nonveg');
CREATE TYPE veg_type AS ENUM ('veg','egg','nonveg');
CREATE TYPE allergen AS ENUM ('peanut','tree_nut','egg','soy','dairy','gluten','shellfish');
CREATE TYPE order_status AS ENUM ('PLACED','ACCEPTED','PREPARING','OUT_FOR_DELIVERY','DELIVERED','CANCELLED');
CREATE DOMAIN paise AS integer CHECK (VALUE >= 0);
CREATE DOMAIN latitude AS double precision CHECK (VALUE BETWEEN -90 AND 90);
CREATE DOMAIN longitude AS double precision CHECK (VALUE BETWEEN -180 AND 180);

-- Auth entities use text identifiers for compatibility with provider-generated IDs.
CREATE TABLE users (
  id text PRIMARY KEY DEFAULT gen_random_uuid()::text,
  name text NOT NULL, email text NOT NULL UNIQUE, email_verified boolean NOT NULL DEFAULT false,
  image text, is_eval boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE accounts (
  id text PRIMARY KEY, user_id text NOT NULL REFERENCES users ON DELETE CASCADE,
  account_id text NOT NULL, provider_id text NOT NULL, password text,
  access_token text, refresh_token text, id_token text, scope text,
  access_token_expires_at timestamptz, refresh_token_expires_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(provider_id,account_id)
);
CREATE TABLE sessions (
  id text PRIMARY KEY, user_id text NOT NULL REFERENCES users ON DELETE CASCADE,
  token text NOT NULL UNIQUE, expires_at timestamptz NOT NULL, ip_address text, user_agent text,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE verifications (
  id text PRIMARY KEY, identifier text NOT NULL, value text NOT NULL, expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE access_tokens (
  digest text PRIMARY KEY, user_id text NOT NULL REFERENCES users ON DELETE CASCADE,
  scopes text[] NOT NULL, created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL, revoked_at timestamptz, CHECK (expires_at > created_at)
);
CREATE TABLE profiles (
  user_id text PRIMARY KEY REFERENCES users ON DELETE CASCADE, city city_name NOT NULL,
  diet diet NOT NULL, allergens allergen[] NOT NULL DEFAULT '{}',
  budget_paise paise NOT NULL DEFAULT 50000, version integer NOT NULL DEFAULT 1 CHECK(version>0),
  CHECK(array_position(allergens,NULL) IS NULL)
);
CREATE TABLE addresses (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id text NOT NULL REFERENCES users ON DELETE CASCADE,
  city city_name NOT NULL, address text, lat latitude NOT NULL, lng longitude NOT NULL,
  estimated boolean NOT NULL DEFAULT false, version integer NOT NULL DEFAULT 1 CHECK(version>0),
  CHECK(estimated OR (address IS NOT NULL AND btrim(address)<>'')), UNIQUE(user_id,id)
);

CREATE TABLE restaurants (
  id text PRIMARY KEY CHECK(id ~ '^R[0-9]{3}$'), name text NOT NULL, city city_name NOT NULL,
  cuisine text NOT NULL, description text NOT NULL, lat latitude NOT NULL, lng longitude NOT NULL,
  rating numeric(2,1) NOT NULL CHECK(rating BETWEEN 0 AND 5),
  open_hours text NOT NULL CHECK(open_hours ~ '^([01][0-9]|2[0-3]):[0-5][0-9]-([01][0-9]|2[0-3]):[0-5][0-9]$'),
  is_open boolean NOT NULL, price_band smallint NOT NULL CHECK(price_band BETWEEN 1 AND 4)
);
CREATE INDEX restaurants_search ON restaurants(city,is_open,lower(cuisine));
CREATE TABLE dishes (
  id text PRIMARY KEY CHECK(id ~ '^D[0-9]{4}$'), restaurant_id text NOT NULL REFERENCES restaurants,
  name text NOT NULL, veg_type veg_type NOT NULL, jain_friendly boolean NOT NULL,
  spice_level smallint NOT NULL CHECK(spice_level BETWEEN 0 AND 5),
  allergens allergen[] NOT NULL CHECK(array_position(allergens,NULL) IS NULL),
  price_paise paise NOT NULL, prep_minutes integer NOT NULL CHECK(prep_minutes>0),
  rating numeric(2,1) NOT NULL CHECK(rating BETWEEN 0 AND 5),
  CHECK(NOT jain_friendly OR veg_type='veg'), UNIQUE(restaurant_id,id)
);
CREATE INDEX dishes_search ON dishes(restaurant_id,lower(name));

CREATE TABLE carts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id text NOT NULL REFERENCES users,
  restaurant_id text REFERENCES restaurants, version integer NOT NULL DEFAULT 1 CHECK(version>0),
  constraints jsonb NOT NULL DEFAULT '{}', state text NOT NULL DEFAULT 'active'
    CHECK(state IN ('active','checked_out','abandoned')),
  shared boolean NOT NULL DEFAULT false, UNIQUE(user_id,id), UNIQUE(id,restaurant_id)
);
CREATE UNIQUE INDEX one_personal_cart ON carts(user_id) WHERE state='active' AND NOT shared;
CREATE TABLE cart_items (
  cart_id uuid NOT NULL, restaurant_id text NOT NULL, dish_id text NOT NULL,
  contributor_id text NOT NULL REFERENCES users, quantity integer NOT NULL CHECK(quantity>0),
  PRIMARY KEY(cart_id,dish_id,contributor_id),
  FOREIGN KEY(cart_id,restaurant_id) REFERENCES carts(id,restaurant_id),
  FOREIGN KEY(restaurant_id,dish_id) REFERENCES dishes(restaurant_id,id)
);
CREATE TABLE groups (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), host_id text NOT NULL,
  cart_id uuid NOT NULL UNIQUE, revision integer NOT NULL DEFAULT 1,
  FOREIGN KEY(host_id,cart_id) REFERENCES carts(user_id,id)
);
CREATE TABLE memberships (
  group_id uuid NOT NULL REFERENCES groups, user_id text NOT NULL REFERENCES users,
  role text NOT NULL CHECK(role IN ('host','member')), PRIMARY KEY(group_id,user_id)
);
CREATE TABLE invites (
  digest text PRIMARY KEY, group_id uuid NOT NULL REFERENCES groups,
  expires_at timestamptz NOT NULL, used_at timestamptz, revoked_at timestamptz
);
CREATE TABLE previews (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), digest text NOT NULL UNIQUE,
  user_id text NOT NULL, cart_id uuid NOT NULL, cart_version integer NOT NULL,
  address_id uuid NOT NULL, address_version integer NOT NULL, profile_version integer NOT NULL,
  group_revision integer, snapshot jsonb NOT NULL, total_paise paise NOT NULL,
  stage text NOT NULL DEFAULT 'pending' CHECK(stage IN ('pending','extra','consumed','void')),
  challenge_digest text UNIQUE, created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL, consumed_at timestamptz,
  CHECK(expires_at>created_at), CHECK((stage='consumed')=(consumed_at IS NOT NULL)),
  FOREIGN KEY(user_id,address_id) REFERENCES addresses(user_id,id),
  FOREIGN KEY(user_id,cart_id) REFERENCES carts(user_id,id), UNIQUE(user_id,cart_id,id)
);
CREATE TABLE approvals (
  preview_id uuid NOT NULL REFERENCES previews, stage smallint NOT NULL CHECK(stage IN (1,2)),
  event_id uuid NOT NULL UNIQUE, created_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY(preview_id,stage)
);
CREATE TABLE orders (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id text NOT NULL,
  cart_id uuid NOT NULL UNIQUE, preview_id uuid NOT NULL UNIQUE, total_paise paise NOT NULL,
  address_snapshot jsonb NOT NULL, status order_status NOT NULL DEFAULT 'PLACED',
  created_at timestamptz NOT NULL DEFAULT now(), next_transition_at timestamptz,
  FOREIGN KEY(user_id,cart_id,preview_id) REFERENCES previews(user_id,cart_id,id)
);
CREATE INDEX orders_history ON orders(user_id,created_at DESC);
CREATE INDEX orders_due ON orders(next_transition_at,status) WHERE next_transition_at IS NOT NULL;
CREATE TABLE order_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), order_id uuid NOT NULL REFERENCES orders,
  dish_id text NOT NULL REFERENCES dishes, name text NOT NULL, unit_paise paise NOT NULL,
  quantity integer NOT NULL CHECK(quantity>0)
);
CREATE TABLE conversations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id text NOT NULL REFERENCES users,
  version integer NOT NULL DEFAULT 1, state jsonb NOT NULL DEFAULT '{}'
);
CREATE TABLE turns (
  conversation_id uuid NOT NULL REFERENCES conversations, client_turn_id text NOT NULL,
  messages jsonb NOT NULL, created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(conversation_id,client_turn_id)
);
CREATE TABLE events (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, audience_id text NOT NULL REFERENCES users,
  order_id uuid REFERENCES orders, kind text NOT NULL, payload jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX events_replay ON events(audience_id,id);
CREATE TABLE idempotency_keys (
  actor_id text NOT NULL REFERENCES users, request_id text NOT NULL, fingerprint text NOT NULL,
  result jsonb NOT NULL, created_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY(actor_id,request_id)
);
