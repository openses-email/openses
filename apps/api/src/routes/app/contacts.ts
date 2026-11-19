import { Hono } from "hono";
import { zValidator } from "@hono/zod-validator";
import { z } from "zod";
import type { AppEnv } from "@/context";
import * as contacts from "@/services/contacts";
import * as topics from "@/services/topics";
import * as segments from "@/services/segments";
import * as unsubscribe from "@/services/unsubscribe";
import * as emails from "@/services/emails";
import * as domains from "@/services/domains";
import { audit } from "@/services/audit";
import { PAGE_SIZE, pageParam } from "@/lib/paging";

const properties = z.record(z.string(), z.string()).optional();
const contactBody = z.object({ email: z.string().email(), name: z.string().max(200).optional(), company: z.string().max(200).optional(), properties, topics: z.array(z.string()).optional() });
const rule = z.object({ id: z.string(), field: z.string(), property: z.string().optional(), op: z.string(), value: z.string().optional() });
const segmentBody = z.object({ name: z.string().min(1).max(120), description: z.string().max(500).optional(), rules: z.array(rule) });
const topicBody = z.object({ name: z.string().min(1).max(80), slug: z.string().max(80).optional(), description: z.string().max(300).optional(), visible: z.boolean().optional(), defaultOptIn: z.boolean().optional() });
const unsubBody = z.object({ listUnsubscribeHeader: z.boolean(), pageTitle: z.string().max(120), pageText: z.string().max(1000), logoUrl: z.string().max(500), allowTopics: z.boolean(), redirectUrl: z.string().max(500), footerText: z.string().max(500) }).partial();

async function withSequences(rows: Awaited<ReturnType<typeof contacts.listContacts>>) {
  const seq = await contacts.sequenceIds(rows.map((r) => r.id));
  return rows.map((r) => contacts.serializeContact(r, seq[r.id] ?? []));
}

export const contactRoutes = new Hono<AppEnv>()
  .get("/", zValidator("query", z.object({ domainId: z.string(), q: z.string().optional(), subscribed: z.enum(["yes", "no"]).optional(), topic: z.string().optional(), segment: z.string().optional(), source: z.enum(["api", "import", "form", "inbound", "dashboard"]).optional(), page: pageParam })), async (c) => {
    const { domainId, page, ...f } = c.req.valid("query");
    const acc = c.get("account").id;
    const [{ rows, total }, onTopics] = await Promise.all([
      contacts.pageContacts(acc, domainId, f, page, PAGE_SIZE),
      f.subscribed === "no" ? 0 : contacts.countContacts(acc, domainId, { ...f, subscribed: "yes" }),
    ]);
    return c.json({ rows: await withSequences(rows), total, onTopics, page, pageSize: PAGE_SIZE });
  })
  .post("/", zValidator("json", contactBody.extend({ domainId: z.string() })), async (c) => {
    const { domainId, ...input } = c.req.valid("json");
    await domains.getDomain(c.get("account").id, domainId);
    const { contact } = await contacts.upsertContact(c.get("account").id, domainId, { ...input, source: "dashboard" });
    return c.json(contacts.serializeContact(contact), 201);
  })
  .post("/import", zValidator("json", z.object({ domainId: z.string(), rows: z.array(z.object({ email: z.string(), name: z.string().optional(), company: z.string().optional(), properties })).max(10_000), topics: z.array(z.string()), updateExisting: z.boolean().default(true) })), async (c) => {
    const { domainId, rows, topics: topicIds, updateExisting } = c.req.valid("json");
    await domains.getDomain(c.get("account").id, domainId);
    const result = await contacts.importContacts(c.get("account").id, domainId, rows, topicIds, updateExisting);
    await audit(c, "contacts.imported", domainId, result as unknown as Record<string, unknown>);
    return c.json(result);
  })
  .get("/:id", async (c) => (await withSequences([await contacts.getContact(c.get("account").id, c.req.param("id"))])).map((x) => c.json(x))[0]!)
  .patch("/:id", zValidator("json", contactBody.partial().extend({ unsubscribedAt: z.string().nullable().optional() })), async (c) => c.json(contacts.serializeContact(await contacts.updateContact(c.get("account").id, c.req.param("id"), c.req.valid("json")))))
  .post("/:id/unsubscribe", async (c) => c.json(contacts.serializeContact(await contacts.unsubscribeAll(c.get("account").id, c.req.param("id")))))
  .get("/:id/emails", async (c) => c.json((await contacts.contactEmails(c.get("account").id, c.req.param("id"))).map((e) => emails.serializeEmail(e))))
  .delete("/:id", async (c) => { await contacts.removeContact(c.get("account").id, c.req.param("id")); return c.body(null, 204); });

export const topicRoutes = new Hono<AppEnv>()
  .get("/", zValidator("query", z.object({ domainId: z.string() })), async (c) => {
    const rows = await topics.listTopics(c.get("account").id, c.req.valid("query").domainId);
    const counts = await topics.subscriberCounts(c.req.valid("query").domainId, rows.map((r) => r.id));
    return c.json(rows.map((r) => topics.serializeTopic(r, counts[r.id] ?? 0)));
  })
  .post("/", zValidator("json", topicBody.extend({ domainId: z.string() })), async (c) => {
    const { domainId, ...input } = c.req.valid("json");
    await domains.getDomain(c.get("account").id, domainId);
    return c.json(topics.serializeTopic(await topics.createTopic(c.get("account").id, domainId, input)), 201);
  })
  .patch("/:id", zValidator("json", topicBody.partial()), async (c) => c.json(topics.serializeTopic(await topics.updateTopic(c.get("account").id, c.req.param("id"), c.req.valid("json")))))
  .delete("/:id", async (c) => { await topics.removeTopic(c.get("account").id, c.req.param("id")); return c.body(null, 204); });

export const segmentRoutes = new Hono<AppEnv>()
  .get("/", zValidator("query", z.object({ domainId: z.string() })), async (c) => c.json(await Promise.all((await segments.listSegments(c.get("account").id, c.req.valid("query").domainId)).map(segments.serializeSegment))))
  .post("/preview", zValidator("json", z.object({ domainId: z.string(), rules: z.array(rule) })), async (c) => {
    const { domainId, rules } = c.req.valid("json");
    await domains.getDomain(c.get("account").id, domainId);
    return c.json({ count: await segments.countMatching(domainId, rules) });
  })
  .post("/", zValidator("json", segmentBody.extend({ domainId: z.string() })), async (c) => {
    const { domainId, ...input } = c.req.valid("json");
    await domains.getDomain(c.get("account").id, domainId);
    return c.json(await segments.serializeSegment(await segments.createSegment(c.get("account").id, domainId, input)), 201);
  })
  .get("/:id", async (c) => c.json(await segments.serializeSegment(await segments.getSegment(c.get("account").id, c.req.param("id")))))
  .get("/:id/usage", async (c) => c.json(await segments.usage(c.get("account").id, c.req.param("id"))))
  .patch("/:id", zValidator("json", segmentBody.partial()), async (c) => c.json(await segments.serializeSegment(await segments.updateSegment(c.get("account").id, c.req.param("id"), c.req.valid("json")))))
  .delete("/:id", async (c) => { await segments.removeSegment(c.get("account").id, c.req.param("id")); return c.body(null, 204); });

export const unsubscribeSettingsRoutes = new Hono<AppEnv>()
  .get("/:domainId", async (c) => {
    await domains.getDomain(c.get("account").id, c.req.param("domainId"));
    return c.json(unsubscribe.serializeSettings(await unsubscribe.getSettings(c.get("account").id, c.req.param("domainId"))));
  })
  .put("/:domainId", zValidator("json", unsubBody), async (c) => {
    await domains.getDomain(c.get("account").id, c.req.param("domainId"));
    return c.json(unsubscribe.serializeSettings(await unsubscribe.saveSettings(c.get("account").id, c.req.param("domainId"), c.req.valid("json"))));
  });
