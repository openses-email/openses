import { and, apiKeys, desc, eq, isNull } from "@openses/db";
import type { ApiKey } from "@openses/db";
import { db } from "@/db";
import { generateApiKey } from "@/auth/api-key";
import { ApiError } from "@/lib/errors";
import { ids } from "@/lib/ids";

export interface CreateKeyInput {
  name: string;
  access: "full" | "send" | "read";
  domainId: string | null;
  expiresAt: string | null;
}

export function listKeys(accountId: string): Promise<ApiKey[]> {
  return db.query.apiKeys.findMany({ where: and(eq(apiKeys.accountId, accountId), isNull(apiKeys.revokedAt)), orderBy: desc(apiKeys.createdAt) });
}

/** Returns the row and, once only, the full key. */
export async function createKey(accountId: string, input: CreateKeyInput): Promise<{ row: ApiKey; key: string }> {
  const { key, prefix, hash } = generateApiKey();
  const [row] = await db
    .insert(apiKeys)
    .values({
      id: ids.apiKey(),
      accountId,
      name: input.name,
      prefix,
      hash,
      access: input.access,
      domainId: input.domainId,
      expiresAt: input.expiresAt ? new Date(input.expiresAt) : null,
    })
    .returning();
  return { row: row!, key };
}

export async function revokeKey(accountId: string, keyId: string): Promise<void> {
  const [row] = await db
    .update(apiKeys)
    .set({ revokedAt: new Date() })
    .where(and(eq(apiKeys.id, keyId), eq(apiKeys.accountId, accountId), isNull(apiKeys.revokedAt)))
    .returning();
  if (!row) throw ApiError.notFound("API key");
}

export function serializeKey(row: ApiKey, requests30d = 0) {
  return {
    id: row.id,
    name: row.name,
    prefix: row.prefix,
    access: row.access,
    domainId: row.domainId,
    expiresAt: row.expiresAt?.toISOString() ?? null,
    createdAt: row.createdAt.toISOString(),
    lastUsedAt: row.lastUsedAt?.toISOString(),
    requests30d,
  };
}
