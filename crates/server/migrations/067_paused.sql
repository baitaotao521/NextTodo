-- A repeating task left alone for a while (docs/design/repeat.md#暂停): only while it repeats and is to do.
ALTER TABLE tasks ADD COLUMN paused INTEGER NOT NULL DEFAULT 0 CHECK (paused IN (0, 1) AND (paused = 0 OR (repeat_every IS NOT NULL AND done_at IS NULL)));
