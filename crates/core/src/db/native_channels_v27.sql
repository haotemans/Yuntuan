-- Channel-native memory/relationship storage: drop forced OneBot QQ compatibility.
-- Every channel keeps only its own records; no cross-channel identity binding.
DROP TRIGGER IF EXISTS trg_qq_memory_links_insert;
DROP TRIGGER IF EXISTS trg_qq_memory_links_delete;
DROP VIEW IF EXISTS memory_processing_aliases;
DROP VIEW IF EXISTS memory_processing_directory;
DROP VIEW IF EXISTS memory_aliases;
DROP VIEW IF EXISTS memory_directory;
DROP VIEW IF EXISTS qq_memory_aliases;
DROP VIEW IF EXISTS qq_memory_directory;
DROP TABLE IF EXISTS memory_identity_links;
DROP TABLE IF EXISTS qq_memory_links;

-- Native directory: one card per person, aliases only inside a single space
-- (the per-space CTEs in memory::spaces::scoped_sql still merge within a space).
CREATE VIEW memory_directory(person_id, directory_id) AS
    SELECT person_id, person_id FROM persons;
CREATE VIEW memory_aliases(person_id, alias) AS
    SELECT person_id, person_id FROM persons WHERE 0;
CREATE VIEW memory_processing_directory(person_id, directory_id) AS
    SELECT person_id, person_id FROM persons;
CREATE VIEW memory_processing_aliases(person_id, alias) AS
    SELECT person_id, person_id FROM persons WHERE 0;

-- A space keeps only records native to it. V25 copied every legacy row into every
-- space; unattributable legacy rows stay with the channel they came from (OneBot).
DELETE FROM memory_space_records
 WHERE imported=1 AND origin_space<>'legacy' AND space_id<>origin_space;
DELETE FROM memory_space_records
 WHERE imported=1 AND origin_space='legacy' AND space_id<>'onebot';
DELETE FROM memory_space_people
 WHERE person_id<>'self' AND space_id<>origin_space;
UPDATE memory_space_people SET directory_id=person_id WHERE directory_id<>person_id;

-- Web chat channel sessions (titles and ordering live beside the messages).
CREATE TABLE IF NOT EXISTS web_chat_sessions (
    chat_id TEXT PRIMARY KEY NOT NULL,
    title TEXT NOT NULL DEFAULT '',
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
);
