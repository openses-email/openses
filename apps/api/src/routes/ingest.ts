import { Hono } from "hono";
import type { SnsMessage } from "@openses/ses";
import { handleSnsMessage } from "@/services/ingest";

/** SNS posts JSON with `text/plain`, so the body is parsed by hand. */
export const ingestRoutes = new Hono().post("/sns/:token", async (c) => {
  const msg = JSON.parse(await c.req.text()) as SnsMessage;
  await handleSnsMessage(c.req.param("token"), msg);
  return c.body(null, 204);
});
