CREATE TABLE nutrichef_history (
  id INTEGER PRIMARY KEY AUTOINCREMENT, user_id TEXT NOT NULL, week TEXT NOT NULL,
  title TEXT NOT NULL, changes TEXT NOT NULL, at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  undone INTEGER NOT NULL DEFAULT 0
);
--> statement-breakpoint
CREATE INDEX nutrichef_history_owner ON nutrichef_history(user_id,id);
