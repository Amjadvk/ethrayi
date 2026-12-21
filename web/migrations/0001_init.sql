-- A browser that has signed in before. Sign in with ChatGPT issues a client ID per user on the
-- first (dynamic) registration; the device remembers it so the next sign-in reuses it.
CREATE TABLE devices (
  id            TEXT PRIMARY KEY,          -- random, stored in a long-lived cookie
  host_id       TEXT NOT NULL,             -- ext_agent_host_id, urn:uuid:…
  client_id     TEXT,                      -- oaiapp_… once issued
  email         TEXT,
  id_token_hint TEXT,
  created_at    INTEGER NOT NULL
);

-- One OAuth attempt in flight: PKCE verifier, state and nonce, consumed by the callback.
CREATE TABLE auth_requests (
  state        TEXT PRIMARY KEY,
  device_id    TEXT NOT NULL,
  verifier     TEXT NOT NULL,
  nonce        TEXT NOT NULL,
  client_id    TEXT NOT NULL,
  redirect_uri TEXT NOT NULL,
  created_at   INTEGER NOT NULL
);

-- A ChatGPT account. `id` is the ID token's `sub`. Tokens are AES-GCM encrypted with TOKEN_KEY.
CREATE TABLE users (
  id            TEXT PRIMARY KEY,
  email         TEXT,
  client_id     TEXT NOT NULL,
  access_token  TEXT,
  refresh_token TEXT,
  scopes        TEXT NOT NULL DEFAULT '',
  expires_at    INTEGER,
  model         TEXT,
  created_at    INTEGER NOT NULL,
  updated_at    INTEGER NOT NULL
);

CREATE TABLE sessions (
  id         TEXT PRIMARY KEY,
  user_id    TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);

CREATE TABLE people (
  id          TEXT PRIMARY KEY,
  user_id     TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name        TEXT NOT NULL,
  color_index INTEGER NOT NULL DEFAULT 0,
  created_at  INTEGER NOT NULL
);
CREATE INDEX people_user ON people(user_id);

CREATE TABLE groups (
  id          TEXT PRIMARY KEY,
  user_id     TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name        TEXT NOT NULL,
  member_ids  TEXT NOT NULL DEFAULT '[]',
  color_index INTEGER NOT NULL DEFAULT 0,
  created_at  INTEGER NOT NULL
);
CREATE INDEX groups_user ON groups(user_id);

-- A finished split: what was asked (people, orders, note) and what ChatGPT answered, as JSON.
-- Read-only once saved. The bill photo itself is never stored.
CREATE TABLE splits (
  id         TEXT PRIMARY KEY,
  user_id    TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title      TEXT NOT NULL,
  data       TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX splits_user ON splits(user_id, created_at DESC);
