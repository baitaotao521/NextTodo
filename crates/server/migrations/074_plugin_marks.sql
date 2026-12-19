-- Plugins' marks on days in the calendar (docs/design/plugins/data.md), the user's: one for each plugin and day.
CREATE TABLE plugin_marks (
    owner_id TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    plugin_id TEXT NOT NULL,
    day TEXT NOT NULL,
    text TEXT NOT NULL,
    color TEXT NOT NULL,
    PRIMARY KEY (owner_id, plugin_id, day)
) STRICT, WITHOUT ROWID;
