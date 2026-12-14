-- How each user last handled each task's reminder, for their other devices to follow
-- (docs/design/dates.md#提醒): seen, or put off `until` then. It goes with its task.
CREATE TABLE reminder_handles (
    owner_id TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    task_id TEXT NOT NULL REFERENCES tasks (id) ON DELETE CASCADE,
    at INTEGER NOT NULL,
    until INTEGER CHECK (until > at),
    PRIMARY KEY (owner_id, task_id)
) STRICT, WITHOUT ROWID;

CREATE INDEX reminder_handles_task ON reminder_handles (task_id);
