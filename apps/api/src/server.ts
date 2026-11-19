import { serve } from "@hono/node-server";
import { env } from "@/env";
import { createApp } from "@/app";
import { runDueJobs } from "@/services/jobs";
import { runMaintenance } from "@/services/maintenance";

/** Local development server. In AWS the same app runs on Lambda (see lambda.ts). */
serve({ fetch: createApp().fetch, port: env.PORT }, (info) => {
  console.log(`openses api listening on http://localhost:${info.port}`);
});

setInterval(() => runDueJobs(20_000).catch((err) => console.error("jobs", err)), 30_000);
setInterval(() => runMaintenance().catch((err) => console.error("maintenance", err)), 3_600_000);
