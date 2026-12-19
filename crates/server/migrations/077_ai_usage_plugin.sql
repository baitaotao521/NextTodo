-- Calls plugins make to the user's model, each with the plugin's id (docs/design/plugins/runtime.md#调用-ai).
-- SQLite can't change a check, so the table is made again.
CREATE TABLE ai_usage_new (
    id INTEGER PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    at INTEGER NOT NULL,
    kind TEXT NOT NULL CHECK (kind IN ('organize', 'tidy', 'test', 'plugin')),
    plugin TEXT CHECK ((plugin IS NOT NULL) = (kind = 'plugin')),
    model TEXT NOT NULL,
    error TEXT,
    input_tokens INTEGER,
    cached_tokens INTEGER,
    output_tokens INTEGER,
    reasoning_tokens INTEGER,
    first_ms INTEGER,
    total_ms INTEGER NOT NULL
) STRICT;
INSERT INTO ai_usage_new
    SELECT id, user_id, at, kind, NULL, model, error, input_tokens, cached_tokens, output_tokens, reasoning_tokens, first_ms, total_ms
    FROM ai_usage;
DROP TABLE ai_usage;
ALTER TABLE ai_usage_new RENAME TO ai_usage;
CREATE INDEX ai_usage_user ON ai_usage (user_id, at);
