-- Every app and browser is on its user's list of devices, saying which it is and whether a phone or a
-- computer, for plugins to be turned on by device (docs/design/plugins.md#启用和设备). Those on it so far
-- were web and desktop apps, which said which. SQLite can't drop a column with a check, so the table is
-- made again.
CREATE TABLE devices_new (
    id TEXT PRIMARY KEY,
    owner_id TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    app TEXT NOT NULL CHECK (app IN ('browser', 'desktop', 'android', 'ios', 'harmony')),
    kind TEXT NOT NULL CHECK (kind IN ('phone', 'computer')),
    pin INTEGER NOT NULL CHECK (pin IN (0, 1)),
    alias TEXT,
    locked INTEGER NOT NULL CHECK (locked IN (0, 1)),
    request TEXT CHECK (request IS NULL OR json_valid(request)),
    session_id TEXT REFERENCES tokens (id) ON DELETE SET NULL
) STRICT;
INSERT INTO devices_new
    SELECT id, owner_id, name, CASE WHEN desktop THEN 'desktop' ELSE 'browser' END, 'computer', pin, alias, locked, request, session_id
    FROM devices;
DROP TABLE devices;
ALTER TABLE devices_new RENAME TO devices;
CREATE INDEX devices_owner ON devices (owner_id);
