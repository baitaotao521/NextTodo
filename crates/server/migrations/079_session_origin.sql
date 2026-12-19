-- The page a session signed in from, as its `Origin` said: the sync connection takes the session's
-- cookie from that page, whatever host a reverse proxy passed on (docs/api.md#同步协议).
ALTER TABLE tokens ADD COLUMN origin TEXT;
