-- The profile picture from Google sign-in. Safe to run more than once.
ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "avatar_url" text;
