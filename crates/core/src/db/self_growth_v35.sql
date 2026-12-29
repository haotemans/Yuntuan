-- V35. The idempotent column additions run before this script in db::migrate.
CREATE UNIQUE INDEX IF NOT EXISTS idx_web_chat_upload_slot
    ON web_chat_media(chat_id, platform_message_id, image_index) WHERE image_index IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_llm_anchor_role ON llm_call_metrics(anchor_msg_id,role);
CREATE INDEX IF NOT EXISTS idx_own_deliveries ON messages(ts,msg_id) WHERE sender_pid='self';
CREATE TABLE IF NOT EXISTS image_reviews (
    source_msg_id INTEGER NOT NULL,
    image_index INTEGER NOT NULL,
    review_msg_id INTEGER PRIMARY KEY REFERENCES messages(msg_id) ON DELETE CASCADE,
    content_hash TEXT NOT NULL,
    region TEXT NOT NULL,
    observation TEXT NOT NULL,
    FOREIGN KEY(source_msg_id,image_index) REFERENCES message_images(msg_id,image_index) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_image_reviews_source ON image_reviews(source_msg_id,image_index,review_msg_id);
CREATE TRIGGER IF NOT EXISTS invalidate_image_review
AFTER UPDATE OF text,sender_pid,sender_bot,chat_id,chat_type,reply_to,external_msg_id ON messages
WHEN OLD.text IS NOT NEW.text OR OLD.sender_pid IS NOT NEW.sender_pid OR OLD.sender_bot IS NOT NEW.sender_bot
  OR OLD.chat_id IS NOT NEW.chat_id OR OLD.chat_type IS NOT NEW.chat_type OR OLD.reply_to IS NOT NEW.reply_to
  OR OLD.external_msg_id IS NOT NEW.external_msg_id
BEGIN
    DELETE FROM image_reviews WHERE source_msg_id=OLD.msg_id OR review_msg_id=OLD.msg_id;
END;
CREATE TRIGGER IF NOT EXISTS invalidate_review_image
AFTER UPDATE OF url,content_hash,meme_id ON message_images
WHEN OLD.url IS NOT NEW.url OR OLD.content_hash IS NOT NEW.content_hash OR OLD.meme_id IS NOT NEW.meme_id
BEGIN
    DELETE FROM image_reviews WHERE source_msg_id=OLD.msg_id AND image_index=OLD.image_index;
END;
