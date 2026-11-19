import type { Contact } from "@openses/db";

/**
 * In-process domain events. Services that react to changes in other services (sequence triggers
 * on contact changes, for instance) subscribe here instead of importing each other.
 */
export interface Events {
  "contact.created": { contact: Contact };
  "contact.updated": { contact: Contact; previous: Contact };
  "contact.topics_added": { contact: Contact; topicIds: string[] };
  "contact.unsubscribed": { contact: Contact };
  "inbound.received": { accountId: string; domainId: string; inboxId: string; threadId: string; from: string; messageId: string };
}

type Handler<K extends keyof Events> = (payload: Events[K]) => Promise<void> | void;
const handlers = new Map<keyof Events, Handler<keyof Events>[]>();

export function on<K extends keyof Events>(event: K, handler: Handler<K>): void {
  const list = handlers.get(event) ?? [];
  list.push(handler as Handler<keyof Events>);
  handlers.set(event, list);
}

/** Runs every handler; a failing handler is logged and does not fail the caller. */
export async function emit<K extends keyof Events>(event: K, payload: Events[K]): Promise<void> {
  for (const h of handlers.get(event) ?? []) {
    try {
      await h(payload);
    } catch (err) {
      console.error(`handler for ${event} failed`, err);
    }
  }
}
