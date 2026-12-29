-- The nullable skill category is added by db::migrate. Tool receipts
-- already contain the original category in their definition snapshot.
CREATE INDEX IF NOT EXISTS idx_skill_usage_time ON capability_invocations(started_at);
CREATE INDEX IF NOT EXISTS idx_tool_usage_time ON task_invocations(started_at);
CREATE INDEX IF NOT EXISTS idx_task_delivery_time ON task_outbox(updated_at);
CREATE INDEX IF NOT EXISTS idx_task_artifact_time ON task_artifacts(created_at);

CREATE INDEX IF NOT EXISTS idx_ledger_messages_time ON messages(ts);
CREATE INDEX IF NOT EXISTS idx_ledger_observed_time ON message_images(observed_at);
