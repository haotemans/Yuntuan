-- The owner is YunTuan, never a per-channel person. Only anonymous milestones
-- and operator-approved text may leave the source conversation.
CREATE TABLE IF NOT EXISTS self_memories (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    kind TEXT NOT NULL CHECK(kind IN ('milestone','lesson','preference','note')),
    origin TEXT NOT NULL CHECK(origin IN ('event','reflection','manual')),
    origin_key TEXT UNIQUE,
    content TEXT NOT NULL CHECK(length(content) BETWEEN 2 AND 160),
    status TEXT NOT NULL CHECK(status IN ('active','pending','paused')),
    revision INTEGER NOT NULL DEFAULT 1,
    source_id INTEGER REFERENCES messages(msg_id) ON DELETE CASCADE,
    question_id INTEGER REFERENCES messages(msg_id) ON DELETE CASCADE,
    feedback_id INTEGER REFERENCES messages(msg_id) ON DELETE CASCADE,
    space_id TEXT,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    CHECK((origin='event') = (kind='milestone')),
    CHECK(origin <> 'reflection' OR
        (question_id IS NOT NULL AND source_id IS NOT NULL AND feedback_id IS NOT NULL
         AND question_id < source_id AND source_id < feedback_id AND space_id IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS idx_self_memory_recall ON self_memories(status,updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_self_memory_source ON self_memories(source_id);
CREATE INDEX IF NOT EXISTS idx_self_memory_question ON self_memories(question_id);
CREATE INDEX IF NOT EXISTS idx_self_memory_feedback ON self_memories(feedback_id);

-- Per-attempt counters only. Never store model output, errors, or source text.
CREATE TABLE IF NOT EXISTS self_review_runs (
    batch_id INTEGER PRIMARY KEY REFERENCES memory_batches(id) ON DELETE CASCADE,
    inspected INTEGER NOT NULL,
    learned INTEGER NOT NULL,
    drafts INTEGER NOT NULL,
    error_kind TEXT CHECK(error_kind IN ('invalid_json','truncated','timeout','request_failed','storage_failed','source_changed'))
);

-- A draft or approved reflection must never outlive its underlying exchange.
CREATE TRIGGER IF NOT EXISTS self_memory_source_changed
AFTER UPDATE OF text,sender_pid,sender_bot,chat_id,chat_type,reply_anchor_id,reply_to,external_msg_id,ts ON messages
WHEN OLD.text IS NOT NEW.text OR OLD.sender_pid IS NOT NEW.sender_pid
  OR OLD.sender_bot IS NOT NEW.sender_bot OR OLD.chat_id IS NOT NEW.chat_id
  OR OLD.chat_type IS NOT NEW.chat_type OR OLD.reply_anchor_id IS NOT NEW.reply_anchor_id
  OR OLD.reply_to IS NOT NEW.reply_to OR OLD.external_msg_id IS NOT NEW.external_msg_id
  OR OLD.ts IS NOT NEW.ts
BEGIN
    DELETE FROM self_memories
    WHERE source_id=OLD.msg_id OR question_id=OLD.msg_id OR feedback_id=OLD.msg_id;
END;
