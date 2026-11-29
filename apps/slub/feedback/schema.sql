-- One row per install, per kind and key. Voting again replaces the row; withdrawing deletes it.
CREATE TABLE IF NOT EXISTS votes (
  kind TEXT NOT NULL,
  key TEXT NOT NULL,
  -- JSON text of the value, or '' when the voter sent only the key.
  value_json TEXT NOT NULL DEFAULT '',
  install_id TEXT NOT NULL,
  app_version TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (kind, key, install_id)
);

CREATE INDEX IF NOT EXISTS votes_by_key ON votes (kind, key, value_json);
