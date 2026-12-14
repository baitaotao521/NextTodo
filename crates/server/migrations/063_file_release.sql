-- A plugin's package the server downloaded from a GitHub release: `{plugin, published_at, notes}`, which
-- installing it goes by (docs/data-model.md#files).
ALTER TABLE files ADD COLUMN release TEXT;
