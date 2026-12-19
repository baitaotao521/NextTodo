-- A plugin's own folders (docs/design/plugins/folders.md): on the one it made, which plugin, and
-- what others can do in it. A hidden one at the root takes no name from the user's.
ALTER TABLE folders ADD COLUMN plugin TEXT;
ALTER TABLE folders ADD COLUMN access TEXT CHECK (access IN ('edit', 'view', 'hidden') AND plugin IS NOT NULL OR access IS NULL AND plugin IS NULL);

DROP INDEX folders_name;
CREATE UNIQUE INDEX folders_name ON folders (owner_id, coalesce(parent_id, ''), CASE WHEN access = 'hidden' THEN plugin ELSE '' END, name);

-- Where in `effects` what went on in plugins' hidden folders is, which the history leaves out: a JSON array,
-- NULL for none.
ALTER TABLE mutations ADD COLUMN hidden TEXT;
