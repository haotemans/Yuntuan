CREATE INDEX IF NOT EXISTS task_file_versions
    ON task_artifacts(task_id, created_by, source_key, task_revision DESC, created_at DESC);

-- The snapshot is authoritative. A missed filesystem write can be retried
-- from those exact bytes, without repeating an Agent or delivery action.
CREATE TABLE IF NOT EXISTS task_archives (
    task_id TEXT NOT NULL REFERENCES tasks(task_id),
    archive_version INTEGER NOT NULL CHECK(archive_version > 0),
    revision INTEGER NOT NULL,
    state TEXT NOT NULL CHECK(state IN ('finished','failed','cancelled','unknown')),
    actor TEXT NOT NULL, chat_type TEXT NOT NULL, chat_id TEXT NOT NULL,
    finished_at INTEGER NOT NULL,
    created_at INTEGER NOT NULL,
    goal TEXT NOT NULL, summary TEXT NOT NULL, filenames TEXT NOT NULL,
    fingerprint TEXT NOT NULL,
    document TEXT NOT NULL CHECK(json_valid(document)),
    sha256 TEXT NOT NULL CHECK(length(sha256)=64),
    file_state TEXT NOT NULL DEFAULT 'pending' CHECK(file_state IN ('pending','ready','blocked')),
    retry_at INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY(task_id, archive_version)
);
CREATE INDEX IF NOT EXISTS archive_time ON task_archives(finished_at DESC, task_id);
CREATE INDEX IF NOT EXISTS archive_scope ON task_archives(actor, chat_type, chat_id, finished_at DESC);
CREATE INDEX IF NOT EXISTS archive_pending ON task_archives(file_state, retry_at);
CREATE TRIGGER IF NOT EXISTS task_archive_immutable
BEFORE UPDATE OF task_id,archive_version,revision,state,actor,chat_type,chat_id,finished_at,
                 created_at,goal,summary,filenames,fingerprint,document,sha256 ON task_archives
BEGIN
    SELECT RAISE(ABORT, 'immutable task snapshot');
END;

CREATE TABLE IF NOT EXISTS task_archive_queue (
    task_id TEXT PRIMARY KEY REFERENCES tasks(task_id),
    queued_at INTEGER NOT NULL DEFAULT (unixepoch())
);
-- Late receipts and new copies append another snapshot only if the facts changed.
CREATE TRIGGER IF NOT EXISTS archive_after_state
AFTER UPDATE OF phase,delivery_state ON task_runtime
WHEN NEW.phase IN ('finished','failed','cancelled','unknown')
BEGIN
    INSERT OR IGNORE INTO task_archive_queue(task_id) VALUES(NEW.task_id);
END;
CREATE TRIGGER IF NOT EXISTS archive_after_copy
AFTER INSERT ON task_artifacts WHEN EXISTS(
    SELECT 1 FROM task_runtime WHERE task_id=NEW.task_id AND phase IN ('finished','failed','cancelled','unknown')
)
BEGIN
    INSERT OR IGNORE INTO task_archive_queue(task_id) VALUES(NEW.task_id);
END;
CREATE TRIGGER IF NOT EXISTS archive_after_outbox_created
AFTER INSERT ON task_outbox WHEN EXISTS(
    SELECT 1 FROM task_runtime WHERE task_id=NEW.task_id AND phase IN ('finished','failed','cancelled','unknown')
)
BEGIN
    INSERT OR IGNORE INTO task_archive_queue(task_id) VALUES(NEW.task_id);
END;
CREATE TRIGGER IF NOT EXISTS archive_after_outbox
AFTER UPDATE OF state,receipt ON task_outbox WHEN EXISTS(
    SELECT 1 FROM task_runtime WHERE task_id=NEW.task_id AND phase IN ('finished','failed','cancelled','unknown')
)
BEGIN
    INSERT OR IGNORE INTO task_archive_queue(task_id) VALUES(NEW.task_id);
END;
CREATE TRIGGER IF NOT EXISTS archive_after_tool
AFTER UPDATE OF state,result ON task_invocations WHEN EXISTS(
    SELECT 1 FROM task_runtime WHERE task_id=NEW.task_id AND phase IN ('finished','failed','cancelled','unknown')
)
BEGIN
    INSERT OR IGNORE INTO task_archive_queue(task_id) VALUES(NEW.task_id);
END;
INSERT OR IGNORE INTO task_archive_queue(task_id)
    SELECT task_id FROM task_runtime WHERE phase IN ('finished','failed','cancelled','unknown');
-- Pre-runtime installations may have only tasks + task_events. Preserve
-- missing scope and revision as unknown, never recreate an execution.
INSERT OR IGNORE INTO task_archive_queue(task_id)
    SELECT t.task_id FROM tasks t LEFT JOIN task_runtime r USING(task_id)
    WHERE r.task_id IS NULL AND t.state IN ('finished','failed','cancelled','unknown');

-- Only a pending human decision is durable. A browser process, the user's
-- input, page pixels, network requests and capability tickets never enter SQLite.
CREATE TABLE IF NOT EXISTS task_browser_wait (
    task_id TEXT PRIMARY KEY REFERENCES tasks(task_id),
    revision INTEGER NOT NULL,
    reason TEXT NOT NULL CHECK(reason IN ('login','confirmation','upload')),
    created_at INTEGER NOT NULL DEFAULT (unixepoch())
);
CREATE TRIGGER IF NOT EXISTS release_browser_wait
AFTER UPDATE OF revision,phase ON task_runtime
WHEN NEW.revision!=OLD.revision OR NEW.phase!='waiting_input'
BEGIN
    DELETE FROM task_browser_wait WHERE task_id=NEW.task_id;
END;

CREATE TABLE IF NOT EXISTS task_send_attempts (
    task_id TEXT NOT NULL,
    revision INTEGER NOT NULL,
    attempted_at INTEGER NOT NULL,
    PRIMARY KEY(task_id,revision),
    FOREIGN KEY(task_id,revision) REFERENCES task_outbox(task_id,revision)
);
CREATE TRIGGER IF NOT EXISTS record_task_send_attempt
AFTER UPDATE OF state ON task_outbox WHEN NEW.state='sending' AND OLD.state!='sending'
BEGIN
    INSERT OR IGNORE INTO task_send_attempts(task_id,revision,attempted_at)
        VALUES(NEW.task_id,NEW.revision,unixepoch());
END;
