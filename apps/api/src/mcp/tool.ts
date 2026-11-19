import type { z } from "zod";
import type { ApiKey } from "@openses/db";
import type { Scope } from "@/auth/scope";

export type Access = ApiKey["access"];
/** A tool runs in the scope of the calling API key; see `@/auth/scope`. */
export type Ctx = Scope;

/**
 * What a tool does, which clients use to group tools and to decide what needs approval:
 * - read:   changes nothing
 * - write:  changes data in the account, and can be changed back
 * - send:   sends email to people outside the account
 * - delete: removes something for good
 */
export type Kind = "read" | "write" | "send" | "delete";

export interface Tool<S extends z.ZodObject = z.ZodObject> {
  name: string;
  /** Shown in the client's tool list. */
  title: string;
  description: string;
  kind: Kind;
  /**
   * A `write` that overwrites or undoes something the account cannot get back on its own (a
   * template's old body, a stopped sequence, a lifted suppression). Reported as destructive.
   */
  destructive?: boolean;
  /** API key access levels that may call it. */
  access: Access[];
  input: S;
  run: (ctx: Ctx, args: z.infer<S>) => Promise<unknown>;
}

export const tool = <S extends z.ZodObject>(t: Tool<S>) => t as unknown as Tool;

export const READ: Access[] = ["full", "read"];
export const WRITE: Access[] = ["full"];

/** MCP tool annotations for a tool. */
export function annotationsOf(t: Tool) {
  return { title: t.title, readOnlyHint: t.kind === "read", destructiveHint: t.kind === "delete" || !!t.destructive, idempotentHint: t.kind !== "send", openWorldHint: t.kind === "send" };
}
