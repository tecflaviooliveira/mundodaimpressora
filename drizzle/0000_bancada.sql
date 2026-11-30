CREATE TABLE workspace (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  version INTEGER NOT NULL,
  sequence INTEGER NOT NULL,
  demo INTEGER NOT NULL,
  activities TEXT NOT NULL
);
--> statement-breakpoint
CREATE TABLE records (
  collection TEXT NOT NULL,
  id TEXT NOT NULL,
  payload TEXT NOT NULL,
  tracking_token TEXT,
  PRIMARY KEY (collection, id)
);
--> statement-breakpoint
CREATE UNIQUE INDEX records_tracking_token ON records (tracking_token);
