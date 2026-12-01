CREATE TABLE workspace (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  version INTEGER NOT NULL DEFAULT 0,
  data JSONB NOT NULL
);
--> statement-breakpoint
CREATE TABLE app_users (
  id UUID PRIMARY KEY,
  username TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('admin', 'technician')),
  active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
--> statement-breakpoint
CREATE TABLE app_sessions (
  token_hash TEXT PRIMARY KEY,
  user_id UUID NOT NULL REFERENCES app_users(id) ON DELETE CASCADE,
  expires_at BIGINT NOT NULL
);
--> statement-breakpoint
CREATE INDEX app_sessions_expiry ON app_sessions (expires_at);
--> statement-breakpoint
CREATE TABLE app_media (
  key TEXT PRIMARY KEY,
  content_type TEXT NOT NULL,
  body BYTEA NOT NULL
);
