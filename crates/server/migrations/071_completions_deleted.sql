-- A completion deleted (docs/design/repeat.md#重复): kept, so that the time done again after takes the next `again`,
-- but no longer counted or shown.
ALTER TABLE completions ADD COLUMN deleted INTEGER NOT NULL DEFAULT 0 CHECK (deleted IN (0, 1));
