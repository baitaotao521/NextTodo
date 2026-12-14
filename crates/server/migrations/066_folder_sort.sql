-- How a folder lists its tasks (docs/design.md#排序): due, start or created; NULL is manual order.
ALTER TABLE folders ADD COLUMN sort_by TEXT;
