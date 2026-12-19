-- Where a plugin's badge goes on a task's row (docs/ui/plugins.md#小标签): 'title' right after the title; with the tags
-- when null.
ALTER TABLE plugin_badges ADD COLUMN place TEXT CHECK (place IN ('title'));
