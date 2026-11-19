import { handle } from "hono/aws-lambda";
import { createApp } from "@/app";
import { runDueJobs } from "@/services/jobs";
import { runMaintenance } from "@/services/maintenance";

/** HTTP entry point (Function URL or API Gateway). */
export const api = handle(createApp());

/** EventBridge schedule, every minute: scheduled sends, webhook deliveries, sequence steps. */
export async function cron(): Promise<{ ran: number }> {
  // Housekeeping once an hour, on the minute after the top of the hour.
  if (new Date().getUTCMinutes() === 1) await runMaintenance().catch((err) => console.error("maintenance", err));
  const ran = await runDueJobs();
  return { ran };
}
