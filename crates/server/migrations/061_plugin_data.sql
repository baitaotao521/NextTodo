-- Each plugin's data, a value of JSON under each key, and its badges on tasks, the user's
-- (docs/design/plugins.md#插件的数据). The data stays as a plugin is removed, unless the user says otherwise;
-- a badge goes with its task.
CREATE TABLE plugin_data (
    owner_id TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    plugin_id TEXT NOT NULL,
    key TEXT NOT NULL,
    value TEXT NOT NULL CHECK (json_valid(value)),
    PRIMARY KEY (owner_id, plugin_id, key)
) STRICT, WITHOUT ROWID;

CREATE TABLE plugin_badges (
    owner_id TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    plugin_id TEXT NOT NULL,
    task_id TEXT NOT NULL REFERENCES tasks (id) ON DELETE CASCADE,
    text TEXT NOT NULL,
    color TEXT NOT NULL,
    PRIMARY KEY (owner_id, plugin_id, task_id)
) STRICT, WITHOUT ROWID;

CREATE INDEX plugin_badges_task ON plugin_badges (task_id);
