import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import * as schema from "./schema";

export type Database = ReturnType<typeof createDatabase>;

/**
 * One connection per process by default. Lambda keeps the process warm between invocations, so a
 * pool of one is the right size for the API; a pooler in front of Postgres handles concurrency.
 * The jobs runner sends broadcasts side by side and asks for a few more with DATABASE_POOL_MAX.
 */
export function createDatabase(url: string) {
  const max = Math.min(20, Math.max(1, Number(process.env.DATABASE_POOL_MAX) || 1));
  const sql = postgres(url, { max, prepare: false, idle_timeout: 20, connect_timeout: 10 });
  return drizzle(sql, { schema });
}
