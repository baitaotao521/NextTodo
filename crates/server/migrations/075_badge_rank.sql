-- What a plugin's badge sorts by, the smallest first (docs/design/plugins/runtime.md); last when null.
ALTER TABLE plugin_badges ADD COLUMN rank INTEGER;
