-- The plugin a change was made by, through `nt.apply`, as the app says (docs/design/plugins.md#插件的数据).
ALTER TABLE mutations ADD COLUMN plugin TEXT;
