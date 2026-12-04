CREATE TABLE IF NOT EXISTS nutrichef_medications_revision (
  user_id TEXT PRIMARY KEY NOT NULL,
  revision INTEGER NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS nutrichef_medications (
  user_id TEXT NOT NULL,
  kind TEXT NOT NULL,
  id TEXT NOT NULL,
  day TEXT NOT NULL,
  state TEXT NOT NULL,
  PRIMARY KEY (user_id, kind, id)
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS nutrichef_medications_day ON nutrichef_medications(user_id, kind, day, id);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS nutrichef_medications_events (
  user_id TEXT NOT NULL,
  id TEXT NOT NULL,
  revision INTEGER NOT NULL,
  request TEXT NOT NULL,
  changes TEXT NOT NULL,
  undone INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (user_id, id)
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS nutrichef_medications_event_revision ON nutrichef_medications_events(user_id, revision);
