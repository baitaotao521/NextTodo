-- What was changed on a computer is saved back into the attachment (docs/design/attachments.md#电脑上改了自动存回):
-- an attachment then has a file other than the one uploaded under its id, and keeps those it had a while,
-- for undoing. SQLite can't drop a foreign key, so the table is made again.
CREATE TABLE attachments_new (
    id TEXT PRIMARY KEY,
    file_id TEXT NOT NULL UNIQUE REFERENCES files (id),
    task_id TEXT REFERENCES tasks (id) ON DELETE CASCADE,
    job_id TEXT REFERENCES ai_jobs (id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    CHECK ((task_id IS NULL) <> (job_id IS NULL))
) STRICT;
INSERT INTO attachments_new SELECT id, id, task_id, job_id, name, created_at FROM attachments;
DROP TABLE attachments;
ALTER TABLE attachments_new RENAME TO attachments;
CREATE INDEX attachments_task ON attachments (task_id);
CREATE INDEX attachments_job ON attachments (job_id);

-- The attachment a file kept for undoing was the content of: before it was saved back, or as the attachment
-- was deleted; no other takes it meanwhile. Those deleted so far had their own id's.
ALTER TABLE files ADD COLUMN old_of TEXT;
CREATE INDEX files_old ON files (old_of) WHERE old_of IS NOT NULL;
UPDATE files SET old_of = id
WHERE id NOT IN (SELECT file_id FROM attachments)
  AND id IN (SELECT json_extract(e.value, '$.before.id') FROM mutations m, json_each(m.effects) e
             WHERE json_extract(e.value, '$.kind') = 'attachment' AND json_extract(e.value, '$.after') IS NULL);
