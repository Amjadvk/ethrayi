-- Face ID / Touch ID sign-in. A passkey finds its account, whose API key stays sealed in users, so
-- signing back in never needs the key pasted again.
CREATE TABLE passkeys (
  id           TEXT PRIMARY KEY,          -- credential id, base64url
  user_id      TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  public_key   TEXT NOT NULL,             -- COSE public key, base64url
  counter      INTEGER NOT NULL DEFAULT 0,
  transports   TEXT,                      -- JSON array, or NULL
  created_at   INTEGER NOT NULL,
  last_used_at INTEGER
);
CREATE INDEX passkeys_user ON passkeys(user_id);
