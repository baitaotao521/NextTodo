-- A community plugin's package as installed: its plugin.json and the file it is kept in, with when it was
-- installed and last updated (docs/design/plugins/install.md). None for a built-in one.
ALTER TABLE plugins ADD COLUMN package TEXT CHECK (package IS NULL OR json_valid(package));
