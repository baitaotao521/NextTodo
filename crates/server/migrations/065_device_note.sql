-- What the user wrote of a device to tell it from the others (docs/data-model.md#devices).
ALTER TABLE devices ADD COLUMN note TEXT;
