-- Additive conversation preferences and successful request metrics; no prompts/keys.
CREATE TABLE IF NOT EXISTS chat_model_settings (
 chat_id TEXT PRIMARY KEY NOT NULL,
 provider TEXT NOT NULL,
 model TEXT NOT NULL,
 context_window INTEGER CHECK(context_window BETWEEN 16384 AND 2097152),
 updated_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS llm_call_metrics (
 id INTEGER PRIMARY KEY AUTOINCREMENT,
 chat_id TEXT NOT NULL,
 anchor_msg_id INTEGER NOT NULL,
 role TEXT NOT NULL,
 provider TEXT NOT NULL,
 model TEXT NOT NULL,
 prompt_tokens INTEGER,
 completion_tokens INTEGER,
 elapsed_ms INTEGER NOT NULL,
 queue_ms INTEGER NOT NULL,
 context_window INTEGER,
 created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS llm_call_metrics_chat ON llm_call_metrics(chat_id,id);
CREATE INDEX IF NOT EXISTS llm_call_metrics_expiry ON llm_call_metrics(created_at);
