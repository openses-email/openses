// Events worth telling whoever runs this instance about (a domain going live, AWS connected).
// Nothing listens by default; an extension's `notify` decides where they go. Never in the way:
// a failed delivery is logged and forgotten.
import { ext } from "@/extensions";

type Fields = Record<string, string | number | null | undefined>;

/** Await it: on Lambda nothing runs after the response is returned. */
export async function notifyOperator(title: string, fields: Fields = {}, accountId?: string): Promise<void> {
  if (!ext.notify) return;
  try {
    await ext.notify(title, fields, accountId);
  } catch {
    console.warn("instance notification failed", title);
  }
}

/** The same, about one account. */
export function notifyAccountEvent(accountId: string, title: string, fields: Fields = {}): Promise<void> {
  return notifyOperator(title, fields, accountId);
}
