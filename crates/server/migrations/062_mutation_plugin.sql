-- The plugin a change was made by, through `nt.apply`, as the app says (docs/design/plugins/data.md).
ALTER TABLE mutations ADD COLUMN plugin TEXT;
