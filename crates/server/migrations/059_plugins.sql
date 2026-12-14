-- The user's plugins and where each is turned on (docs/design/plugins.md#启用和设备): a built-in one not here
-- is on where it is by default. The switches for the lunar days and the days off become those plugins', on
-- all devices or none. The countdown plugin is on for whoever had it on for every task or for a tag, and the
-- switch for every task becomes the plugin's “所有事项”.
CREATE TABLE plugins (
    owner_id TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    id TEXT NOT NULL,
    "on" TEXT NOT NULL CHECK (json_valid("on")),
    PRIMARY KEY (owner_id, id)
) STRICT;
INSERT INTO plugins (owner_id, id, "on")
    SELECT id, 'lunar', '"none"' FROM users WHERE prefs ->> '$.lunar' = 0
    UNION ALL
    SELECT id, 'holidays', '"none"' FROM users WHERE prefs ->> '$.holidays' = 0
    UNION ALL
    SELECT id, 'countdown', '"all"' FROM users
    WHERE prefs ->> '$.countdown' = 1 OR EXISTS (SELECT 1 FROM json_each(prefs, '$.tag_styles') WHERE value ->> '$.countdown' = 1);
UPDATE users SET prefs = json_set(prefs, '$.countdown_all', json(prefs -> '$.countdown')) WHERE prefs -> '$.countdown' IS NOT NULL;
UPDATE users SET prefs = json_remove(prefs, '$.countdown', '$.lunar', '$.holidays');
