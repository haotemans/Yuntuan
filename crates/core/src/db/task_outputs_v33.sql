-- Preserve every V32 artifact identifier, content key and parent link. A
-- workspace export belongs to a task, but never manufactures a send request.
CREATE TABLE task_outputs_v33 (
    artifact_id TEXT PRIMARY KEY NOT NULL,
    task_id TEXT NOT NULL REFERENCES tasks(task_id),
    task_revision INTEGER NOT NULL,
    source_index INTEGER CHECK(source_index BETWEEN 0 AND 3),
    source_key TEXT,
    kind TEXT NOT NULL DEFAULT 'output' CHECK(kind='output'),
    storage_key TEXT NOT NULL UNIQUE,
    original_name TEXT NOT NULL,
    media_type TEXT NOT NULL,
    size_bytes INTEGER NOT NULL CHECK(size_bytes BETWEEN 1 AND 31457280),
    sha256 TEXT NOT NULL CHECK(length(sha256)=64),
    parent_artifact_id TEXT REFERENCES task_outputs_v33(artifact_id),
    created_by TEXT NOT NULL,
    state TEXT NOT NULL DEFAULT 'ready' CHECK(state='ready'),
    created_at INTEGER NOT NULL DEFAULT (unixepoch()),
    CHECK((source_index IS NULL) != (source_key IS NULL)),
    UNIQUE(task_id, task_revision, source_index)
);
INSERT INTO task_outputs_v33(
    artifact_id, task_id, task_revision, source_index, kind, storage_key,
    original_name, media_type, size_bytes, sha256, parent_artifact_id, created_by, state, created_at
) SELECT artifact_id, task_id, task_revision, source_index, kind, storage_key,
    original_name, media_type, size_bytes, sha256, parent_artifact_id, created_by, state, created_at
FROM task_artifacts;
DROP TABLE task_artifacts;
ALTER TABLE task_outputs_v33 RENAME TO task_artifacts;
