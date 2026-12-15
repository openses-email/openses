-- Safe to run more than once.
ALTER TABLE "sequences" ADD COLUMN IF NOT EXISTS "exit_on_leave" boolean DEFAULT false NOT NULL;
