-- The folders a plugin may read and change beyond its own, as the user chose (docs/design/plugins/permissions.md): a JSON
-- array of folder ids; all when null.
ALTER TABLE plugins ADD COLUMN scope TEXT CHECK (scope IS NULL OR json_valid(scope));
