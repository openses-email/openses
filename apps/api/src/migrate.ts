import path from "node:path";
import { runMigrations } from "@openses/db/migrator";

/**
 * Creates and updates the tables. The SST stack invokes this on every deploy, before anyone uses the
 * new code, so installing and updating never needs a database connection from your own machine.
 * The stack copies `packages/db/migrations` next to the bundle.
 */
export async function handler(): Promise<{ ok: true }> {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("DATABASE_URL is required");
  await runMigrations(url, path.resolve(process.env.MIGRATIONS_DIR ?? "migrations"));
  return { ok: true };
}
