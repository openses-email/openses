import { Hono } from "hono";
import type { AppEnv } from "@/context";
import * as domains from "@/services/domains";
import * as regions from "@/services/regions";
import * as stats from "@/services/stats";
import { inboxAccess } from "@/auth/inbox-access";

export const overviewRoutes = new Hono<AppEnv>()
  .get("/overview/:domainId", async (c) => {
    const acc = c.get("account");
    const domainId = c.req.param("domainId");
    const [domain, scope, regionRows] = await Promise.all([domains.getDomain(acc.id, domainId), stats.domainScope(acc.id, domainId), regions.listRegions(acc.id)]);
    const [days, activity] = await Promise.all([stats.dailyStats(scope), stats.recentActivity(scope)]);
    return c.json({
      days,
      activity,
      region: regions.serializeRegion(domain.region, regionRows.find((r) => r.region === domain.region)),
      domain: domains.serializeDomain(domain),
    });
  })
  .get("/stats/:domainId", async (c) => {
    const scope = await stats.domainScope(c.get("account").id, c.req.param("domainId"));
    const [days, unread] = await Promise.all([stats.dailyStats(scope), stats.unreadThreads(scope, await inboxAccess(c))]);
    return c.json(stats.summarise(days, unread));
  });
