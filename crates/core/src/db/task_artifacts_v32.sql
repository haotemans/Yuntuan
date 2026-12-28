-- Existing outbox entries remain untouched. A copy is published only after validation.
CREATE TABLE IF NOT EXISTS task_artifacts (
    artifact_id TEXT PRIMARY KEY NOT NULL,
    task_id TEXT NOT NULL,
    task_revision INTEGER NOT NULL,
    source_index INTEGER NOT NULL CHECK(source_index BETWEEN 0 AND 3),
    kind TEXT NOT NULL DEFAULT 'output' CHECK(kind = 'output'),
    storage_key TEXT NOT NULL UNIQUE,
    original_name TEXT NOT NULL,
    media_type TEXT NOT NULL,
    size_bytes INTEGER NOT NULL CHECK(size_bytes BETWEEN 1 AND 31457280),
    sha256 TEXT NOT NULL CHECK(length(sha256) = 64),
    parent_artifact_id TEXT REFERENCES task_artifacts(artifact_id),
    created_by TEXT NOT NULL,
    state TEXT NOT NULL DEFAULT 'ready' CHECK(state = 'ready'),
    created_at INTEGER NOT NULL DEFAULT (unixepoch()),
    UNIQUE(task_id, task_revision, source_index),
    FOREIGN KEY(task_id, task_revision) REFERENCES task_outbox(task_id, revision)
);
