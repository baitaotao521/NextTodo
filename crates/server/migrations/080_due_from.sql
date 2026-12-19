-- The start of a task's span (docs/design/dates.md#时段), the API's `due.from`, and the reminders by it. Not
-- start_date, the day a task can be done from, which kept its name. Before the due date, or on that day
-- before its time: at a time just when the due date has one.
ALTER TABLE tasks ADD COLUMN due_from_date TEXT CHECK (
    due_from_date IS NULL OR (due_date IS NOT NULL AND (due_from_date < due_date OR (due_from_date = due_date AND due_time IS NOT NULL)))
);
ALTER TABLE tasks ADD COLUMN due_from_time TEXT CHECK (
    (due_from_date IS NULL AND due_from_time IS NULL)
    OR (due_from_date IS NOT NULL AND (due_from_time IS NULL) = (due_time IS NULL) AND (due_from_date < due_date OR due_from_time < due_time))
);
ALTER TABLE tasks ADD COLUMN due_from_reminders TEXT CHECK (
    due_from_reminders IS NULL OR (due_from_date IS NOT NULL AND json_valid(due_from_reminders))
);
