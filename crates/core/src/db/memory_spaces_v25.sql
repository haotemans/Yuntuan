-- Independent channel-owned memory/relationship snapshots. Legacy source tables
-- and message evidence remain intact for rollback and provenance.
CREATE TABLE IF NOT EXISTS memory_spaces (
 id TEXT PRIMARY KEY NOT NULL,
 title TEXT NOT NULL,
 created_at INTEGER NOT NULL,
 baseline_msg_id INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS memory_space_routes (
 chat_id TEXT NOT NULL,
 chat_type TEXT NOT NULL,
 space_id TEXT NOT NULL REFERENCES memory_spaces(id),
 PRIMARY KEY(chat_id,chat_type)
);
CREATE TABLE IF NOT EXISTS memory_space_origins (
 person_id TEXT PRIMARY KEY NOT NULL,
 space_id TEXT NOT NULL REFERENCES memory_spaces(id)
);
CREATE TABLE IF NOT EXISTS memory_space_people (
 space_id TEXT NOT NULL REFERENCES memory_spaces(id),
 person_id TEXT NOT NULL,
 directory_id TEXT NOT NULL,
 origin_space TEXT NOT NULL,
 PRIMARY KEY(space_id,person_id)
);
CREATE INDEX IF NOT EXISTS memory_space_directory ON memory_space_people(space_id,directory_id);
CREATE TABLE IF NOT EXISTS memory_space_records (
 space_id TEXT NOT NULL REFERENCES memory_spaces(id),
 collection TEXT NOT NULL,
 record_key TEXT NOT NULL,
 record_id INTEGER NOT NULL,
 payload TEXT NOT NULL CHECK(json_valid(payload)),
 origin_space TEXT NOT NULL,
 imported INTEGER NOT NULL CHECK(imported IN (0,1)),
 updated_at INTEGER NOT NULL,
 PRIMARY KEY(space_id,collection,record_key)
);
CREATE INDEX IF NOT EXISTS memory_space_record_owner ON memory_space_records(space_id,collection,json_extract(payload,'$.owner_id'));
CREATE INDEX IF NOT EXISTS memory_space_record_person ON memory_space_records(space_id,collection,json_extract(payload,'$.person_id'));
CREATE TABLE IF NOT EXISTS memory_space_migrations (
 space_id TEXT NOT NULL REFERENCES memory_spaces(id),
 collection TEXT NOT NULL,
 source_count INTEGER NOT NULL,
 copied_count INTEGER NOT NULL,
 migrated_at INTEGER NOT NULL,
 PRIMARY KEY(space_id,collection)
);
