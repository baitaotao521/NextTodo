-- Where in the app what is in a plugin's `edit` or `view` folder shows, as a JSON array of places, as the
-- plugin chose (docs/design/plugins/folders.md): everywhere when null.
ALTER TABLE folders ADD COLUMN show TEXT CHECK (show IS NULL OR (access IN ('edit', 'view') AND json_valid(show)));

-- One kept out of the folder tree names apart from the user's, as a hidden one does.
DROP INDEX folders_name;
CREATE UNIQUE INDEX folders_name ON folders (owner_id, coalesce(parent_id, ''), CASE WHEN access = 'hidden' OR instr(show, '"tree"') = 0 THEN plugin ELSE '' END, name);
