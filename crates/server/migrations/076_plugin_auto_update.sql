-- Whether the daily check puts a newer version of a plugin from GitHub in place by itself, as the user chose
-- (docs/design/plugins/install.md): each waits for the user when off.
ALTER TABLE plugins ADD COLUMN auto_update INTEGER NOT NULL DEFAULT 1 CHECK (auto_update IN (0, 1));
