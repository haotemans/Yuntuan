-- Web 聊天渠道的媒体附件：发送时复制到数据目录，并按平台消息编号关联到机器人消息。
CREATE TABLE IF NOT EXISTS web_chat_media (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    chat_id TEXT NOT NULL,
    platform_message_id INTEGER NOT NULL,
    path TEXT NOT NULL,
    mime TEXT NOT NULL,
    bytes INTEGER NOT NULL,
    created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_web_chat_media_message
    ON web_chat_media(chat_id, platform_message_id);
