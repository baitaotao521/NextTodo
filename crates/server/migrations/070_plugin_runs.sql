-- Runs of plugins' actions agents asked for (docs/design/plugins/agent.md): queued ones, with no
-- sent_at, and those handed to a device and not over yet.
CREATE TABLE plugin_runs (
    id TEXT PRIMARY KEY,
    owner_id TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    plugin_id TEXT NOT NULL,
    action TEXT NOT NULL,
    args TEXT NOT NULL,
    agent TEXT,
    created_at INTEGER NOT NULL,
    sent_at INTEGER
) STRICT;

CREATE INDEX plugin_runs_queued ON plugin_runs (owner_id, plugin_id, created_at) WHERE sent_at IS NULL;
