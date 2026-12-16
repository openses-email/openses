import { Hono } from "hono";
import { cors } from "hono/cors";
import { z, ZodError } from "zod";
import type { ApiKey } from "@openses/db";
import type { AppEnv } from "@/context";
import { bearerKey, principalFromKey } from "@/auth/api-key";
import { env } from "@/env";
import { ApiError } from "@/lib/errors";
import { TOOLS, annotationsOf, type Ctx } from "@/mcp";

/**
 * The MCP server: the API as tools for Claude, Cursor and other agents.
 *
 * Streamable HTTP without sessions or server-sent events: every JSON-RPC request is a POST that
 * gets a JSON answer, which is all a tools-only server needs and what fits a Lambda. The API key
 * decides which tools exist (`access`) and which domains they can touch (`domainId`). The tools
 * themselves live in src/mcp.
 *
 * The key arrives as `Authorization: Bearer <key>`, or as `?token=<key>` for clients that can only
 * be given a URL. Clients that speak OAuth are sent to routes/oauth.ts by the 401 below and come
 * back with a key of their own.
 */

const PROTOCOL_VERSIONS = ["2025-06-18", "2025-03-26", "2024-11-05"];
const SERVER = { name: "openses", title: "OpenSES", version: "0.2.0" };
/** Tool names from before Sequences became Automations and Broadcasts became Campaigns; calls by them still work. */
const RENAMED: Record<string, string> = { sequences_list: "automations_list", sequences_enroll: "automations_enroll", sequences_stop: "automations_stop", broadcasts_list: "campaigns_list" };

const INSTRUCTIONS = [
  "OpenSES sends and receives email through the account's own Amazon SES.",
  "Tools that read (search, list) cover every domain of the account unless `domain` names one. Tools that create something need `domain` when the key reaches more than one; domains_status lists them.",
  "emails_send is for one-off and transactional email. To write to a person from an inbox so that their answer comes back to it, use inbox_compose or inbox_reply.",
  "Tools that send email reach real people: send only what the user asked for.",
  "When triaging an inbox, or when the user has not asked you to send, write replies with inbox_draft: the draft waits in the conversation for a person to review and send.",
].join(" ");

// ---------------------------------------------------------------------------
// JSON-RPC
// ---------------------------------------------------------------------------

interface RpcRequest { jsonrpc?: string; id?: string | number | null; method?: string; params?: Record<string, unknown> }

const rpcResult = (id: RpcRequest["id"], result: unknown) => ({ jsonrpc: "2.0" as const, id: id ?? null, result });
const rpcError = (id: RpcRequest["id"], code: number, message: string) => ({ jsonrpc: "2.0" as const, id: id ?? null, error: { code, message } });

const toolsFor = (key: ApiKey) => TOOLS.filter((t) => t.access.includes(key.access));

/** What went wrong, in words the agent can act on. Unexpected errors are logged and kept vague. */
function describeError(err: unknown): string {
  if (err instanceof ApiError) return err.message;
  if (err instanceof ZodError) return `invalid arguments: ${err.issues.map((i) => `${i.path.join(".") || "input"}: ${i.message}`).join("; ")}`;
  const aws = err as { $metadata?: unknown; name?: string; message?: string };
  if (aws?.$metadata) return `${aws.name}: ${aws.message}`;
  console.error("mcp tool failed", err);
  return "something went wrong";
}

async function callTool(ctx: Ctx, params: RpcRequest["params"]) {
  const name = String(params?.name ?? "");
  const found = TOOLS.find((t) => t.name === (RENAMED[name] ?? name));
  try {
    if (!found) throw ApiError.badRequest("unknown_tool", `unknown tool ${name}`);
    if (!found.access.includes(ctx.apiKey.access)) throw ApiError.forbidden(`this API key has ${ctx.apiKey.access} access; ${name} needs ${found.access.join(" or ")}`);
    const result = await found.run(ctx, found.input.parse(params?.arguments ?? {}));
    return { content: [{ type: "text", text: JSON.stringify(result, null, 2) }] };
  } catch (err) {
    return { content: [{ type: "text", text: describeError(err) }], isError: true };
  }
}

/** Answers one message; notifications and client responses get none. */
async function handle(ctx: Ctx, msg: RpcRequest) {
  if (!msg || typeof msg !== "object" || msg.jsonrpc !== "2.0") return rpcError(msg?.id, -32600, "invalid request");
  if (typeof msg.method !== "string") return null;
  if (msg.id === undefined || msg.id === null) return null;
  switch (msg.method) {
    case "initialize": {
      const wanted = String(msg.params?.protocolVersion ?? "");
      return rpcResult(msg.id, { protocolVersion: PROTOCOL_VERSIONS.includes(wanted) ? wanted : PROTOCOL_VERSIONS[0], capabilities: { tools: { listChanged: false } }, serverInfo: SERVER, instructions: INSTRUCTIONS });
    }
    case "ping":
      return rpcResult(msg.id, {});
    case "tools/list":
      return rpcResult(msg.id, { tools: toolsFor(ctx.apiKey).map((t) => ({ name: t.name, title: t.title, description: t.description, inputSchema: z.toJSONSchema(t.input, { io: "input" }), annotations: annotationsOf(t) })) });
    case "tools/call":
      return rpcResult(msg.id, await callTool(ctx, msg.params));
    default:
      return rpcError(msg.id, -32601, `method not found: ${msg.method}`);
  }
}

export const mcpRoutes = new Hono<AppEnv>()
  .use("*", cors({ origin: "*", allowMethods: ["POST", "OPTIONS"], allowHeaders: ["content-type", "authorization", "accept", "mcp-protocol-version", "mcp-session-id"] }))
  .post("/", async (c) => {
    const principal = await principalFromKey(bearerKey(c) ?? c.req.query("token"));
    if (!principal || principal.kind !== "api_key") {
      c.header("WWW-Authenticate", `Bearer realm="OpenSES", resource_metadata="${env.API_URL}/.well-known/oauth-protected-resource/mcp"`);
      return c.json({ jsonrpc: "2.0", id: null, error: { code: -32001, message: "invalid or missing API key; send it as Authorization: Bearer <key>, as ?token=<key>, or sign in with OAuth" } }, 401);
    }
    c.set("principal", principal);
    c.set("account", principal.account);
    const ctx: Ctx = { account: principal.account, apiKey: principal.apiKey };

    let body: unknown;
    try { body = await c.req.json(); } catch { return c.json(rpcError(null, -32700, "parse error"), 400); }
    if (Array.isArray(body)) {
      const answers = (await Promise.all(body.map((m) => handle(ctx, m as RpcRequest)))).filter((a) => a !== null);
      return answers.length ? c.json(answers) : c.body(null, 202);
    }
    const answer = await handle(ctx, body as RpcRequest);
    return answer ? c.json(answer) : c.body(null, 202);
  })
  // No server-initiated messages and no sessions, so there is nothing to stream or to end.
  .all("/", (c) => { c.header("Allow", "POST"); return c.json(rpcError(null, -32000, "method not allowed; POST JSON-RPC messages to this endpoint"), 405); });
