-- One email addressed to several inboxes is filed in each of them, so a Message-ID is no longer
-- unique in an account. Safe to run more than once.
DROP INDEX IF EXISTS "messages_message_id_idx";--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "messages_message_id_idx" ON "messages" USING btree ("account_id","message_id");
