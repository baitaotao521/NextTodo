-- The ways a user's reminders also go out, each with what to send, of which tasks and when
-- (docs/design/push.md): `digested` is the day the last daily digest went out; `target`, where a way
-- but email and QQ goes, a bot's or a Webhook's address and how to send to it. Email reminders that
-- were on are such a way now. The reminders sent, each once by each way. The QQ bot the server sends
-- by, and each user's QQ bound to it.
CREATE TABLE channels (
    user_id TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    kind TEXT NOT NULL CHECK (kind IN ('email', 'qq', 'feishu', 'dingtalk', 'wecom', 'webhook')),
    enabled INTEGER NOT NULL CHECK (enabled IN (0, 1)),
    remind INTEGER NOT NULL DEFAULT 1 CHECK (remind IN (0, 1)),
    digest TEXT,
    digested TEXT,
    filter TEXT CHECK (filter IS NULL OR json_valid(filter)),
    hide INTEGER NOT NULL DEFAULT 0 CHECK (hide IN (0, 1)),
    quiet TEXT CHECK (quiet IS NULL OR json_valid(quiet)),
    target TEXT CHECK (target IS NULL OR json_valid(target)),
    PRIMARY KEY (user_id, kind)
) STRICT, WITHOUT ROWID;
INSERT INTO channels (user_id, kind, enabled) SELECT id, 'email', 1 FROM users WHERE email_reminders;
ALTER TABLE users DROP COLUMN email_reminders;
CREATE TABLE pushed (
    user_id TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    kind TEXT NOT NULL,
    task_id TEXT NOT NULL,
    at INTEGER NOT NULL,
    sent_at INTEGER NOT NULL,
    PRIMARY KEY (user_id, kind, task_id, at)
) STRICT, WITHOUT ROWID;
INSERT INTO pushed SELECT user_id, 'email', task_id, at, sent_at FROM email_sent;
DROP TABLE email_sent;
ALTER TABLE server_settings ADD COLUMN qq TEXT CHECK (qq IS NULL OR json_valid(qq));
ALTER TABLE users ADD COLUMN qq TEXT CHECK (qq IS NULL OR json_valid(qq));
