-- Uploading the daily snapshots to a drive, set by the server's administrator in the app
-- (docs/deploy.md#上传到网盘).
ALTER TABLE server_settings ADD COLUMN backup TEXT CHECK (backup IS NULL OR json_valid(backup));
