import { fileURLToPath } from "node:url";
import path from "node:path";
import { runMigrations } from "./migrator";

const url = process.env.DATABASE_URL;
if (!url) throw new Error("DATABASE_URL is required");

await runMigrations(url, path.join(path.dirname(fileURLToPath(import.meta.url)), "../migrations"));
console.log("migrations applied");
