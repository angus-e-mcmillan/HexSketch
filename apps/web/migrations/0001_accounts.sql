-- HexSketch accounts (apps/web/accounts.ts). Times are Unix seconds.

CREATE TABLE accounts (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,           -- lower case
  name TEXT NOT NULL,
  institution TEXT,
  role TEXT,
  news INTEGER NOT NULL DEFAULT 0,      -- 1: asked for news by email
  blocked INTEGER NOT NULL DEFAULT 0,
  created INTEGER NOT NULL,
  seen INTEGER NOT NULL
);

-- A code on its way to somebody. Only its fingerprint is kept.
CREATE TABLE codes (
  email TEXT PRIMARY KEY,
  hash TEXT NOT NULL,
  tries INTEGER NOT NULL DEFAULT 0,
  until INTEGER NOT NULL
);

-- Where an account is signed in: browsers and computers. The token is not kept, only its fingerprint.
CREATE TABLE sessions (
  hash TEXT PRIMARY KEY,
  account TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  device TEXT NOT NULL,
  created INTEGER NOT NULL,
  seen INTEGER NOT NULL
);
CREATE INDEX sessions_account ON sessions(account);

-- How often something has been asked for lately. Addresses are kept only as fingerprints.
CREATE TABLE limits (
  key TEXT PRIMARY KEY,
  count INTEGER NOT NULL,
  until INTEGER NOT NULL
);
