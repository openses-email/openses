import { createDatabase } from "@openses/db";
import { env } from "@/env";

/** One database handle per process (Lambda container or dev server). */
export const db = createDatabase(env.DATABASE_URL);
