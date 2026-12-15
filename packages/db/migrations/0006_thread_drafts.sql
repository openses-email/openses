-- A reply that is written but not sent, one per thread. Safe to run more than once.
CREATE TABLE IF NOT EXISTS "thread_drafts" (
	"thread_id" text PRIMARY KEY NOT NULL REFERENCES "threads"("id") ON DELETE cascade,
	"account_id" text NOT NULL REFERENCES "accounts"("id") ON DELETE cascade,
	"text" text NOT NULL,
	"html" text,
	"source" text DEFAULT 'user' NOT NULL,
	"author_id" text REFERENCES "users"("id") ON DELETE set null,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "thread_drafts_account_idx" ON "thread_drafts" USING btree ("account_id");
