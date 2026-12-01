CREATE TABLE nutrichef_plan_runs (
  user_id TEXT NOT NULL,
  id TEXT NOT NULL,
  week TEXT NOT NULL,
  week_revision INTEGER NOT NULL,
  registry_revision INTEGER NOT NULL,
  state TEXT NOT NULL,
  expires_at INTEGER NOT NULL,
  commit_key TEXT,
  PRIMARY KEY (user_id, id)
);
--> statement-breakpoint
CREATE INDEX nutrichef_plan_runs_expiry ON nutrichef_plan_runs(user_id, expires_at);
