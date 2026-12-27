-- One observation per actual follow-up, never a rewrite of a persona or person.
CREATE TABLE IF NOT EXISTS self_experiences (
    feedback_id INTEGER PRIMARY KEY REFERENCES messages(msg_id) ON DELETE CASCADE,
    reply_id INTEGER NOT NULL REFERENCES messages(msg_id) ON DELETE CASCADE,
    question_id INTEGER NOT NULL REFERENCES messages(msg_id) ON DELETE CASCADE,
    space_id TEXT NOT NULL,
    chat_id TEXT NOT NULL,
    chat_type TEXT NOT NULL CHECK(chat_type IN ('group','private')),
    practice TEXT NOT NULL,
    outcome TEXT NOT NULL CHECK(outcome IN ('helpful','correction')),
    reflection TEXT NOT NULL CHECK(length(reflection) BETWEEN 4 AND 120),
    created_at INTEGER NOT NULL,
    CHECK(question_id < reply_id AND reply_id < feedback_id)
);
CREATE INDEX IF NOT EXISTS idx_self_reply ON self_experiences(reply_id);
CREATE INDEX IF NOT EXISTS idx_self_question ON self_experiences(question_id);
CREATE INDEX IF NOT EXISTS idx_self_local ON self_experiences(chat_id,chat_type,feedback_id);
CREATE INDEX IF NOT EXISTS idx_self_practice ON self_experiences(practice,space_id,feedback_id);
CREATE TABLE IF NOT EXISTS self_experience_paused (
    practice TEXT PRIMARY KEY NOT NULL,
    paused_at INTEGER NOT NULL
);

-- Do not keep a derived lesson after its attribution or original text changes.
CREATE TRIGGER IF NOT EXISTS self_experience_source_changed
AFTER UPDATE OF text,sender_pid,sender_bot,chat_id,chat_type,reply_anchor_id,reply_to,external_msg_id,ts ON messages
WHEN OLD.text IS NOT NEW.text OR OLD.sender_pid IS NOT NEW.sender_pid
  OR OLD.sender_bot IS NOT NEW.sender_bot OR OLD.chat_id IS NOT NEW.chat_id
  OR OLD.chat_type IS NOT NEW.chat_type OR OLD.reply_anchor_id IS NOT NEW.reply_anchor_id
  OR OLD.reply_to IS NOT NEW.reply_to OR OLD.external_msg_id IS NOT NEW.external_msg_id
  OR OLD.ts IS NOT NEW.ts
BEGIN
    DELETE FROM self_experiences
    WHERE question_id=OLD.msg_id OR reply_id=OLD.msg_id OR feedback_id=OLD.msg_id;
END;
