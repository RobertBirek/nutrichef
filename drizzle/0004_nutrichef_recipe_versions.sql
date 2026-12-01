CREATE TABLE nutrichef_recipe_versions (
  user_id TEXT NOT NULL,
  recipe_id TEXT NOT NULL,
  revision INTEGER NOT NULL,
  state TEXT NOT NULL,
  archived_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (user_id, recipe_id, revision)
);
