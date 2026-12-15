import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { Loader2, RefreshCw, ShieldCheck, TriangleAlert } from "lucide-react";
import { Link } from "@tanstack/react-router";
import { useDomain } from "@/lib/domain";
import { toast } from "sonner";
import { api } from "@/lib/api";
import { errorMessage } from "@/lib/http";
import type { Domain } from "@/lib/types";
import { Section, CardList, CardRow } from "@/components/page";
import { Dot, Pill } from "@/components/status";
import { ConfirmDialog, SubdomainInput } from "@/components/form";
import { Button } from "@/components/ui/button";
import { CopyValue } from "@/components/copy-value";

const fail = (err: unknown) => toast.error(errorMessage(err));

/** The risk of sending marketing email without a link domain, in one sentence. Shared with the send screens. */
export const NO_LINK_DOMAIN_WARNING = "Without a link domain, unsubscribe links point to a domain shared with other senders, so your campaigns are much more likely to land in spam.";

/**
 * Link domain: unsubscribe links on a subdomain of the customer's own domain, served by a
 * certificate and CloudFront distribution OpenSES creates in their AWS account.
 */
export function LinkDomainSection({ domain }: { domain: Domain }) {
  const qc = useQueryClient();
  const link = domain.link;
  const [sub, setSub] = useState("links");
  const [confirm, setConfirm] = useState(false);
  const refresh = (d: Domain) => { qc.setQueryData(["domain", domain.id], d); qc.invalidateQueries({ queryKey: ["domains"] }); };
  const start = useMutation({ mutationFn: () => api.setLinkDomain(domain.id, `${sub.trim()}.${domain.name}`), onSuccess: (d) => { refresh(d); toast.success("Setting up. Add the records below as they appear."); }, onError: fail });
  const check = useMutation({ mutationFn: () => api.checkLinkDomain(domain.id), onSuccess: refresh, onError: fail });
  const remove = useMutation({ mutationFn: () => api.removeLinkDomain(domain.id), onSuccess: (d) => { refresh(d); setConfirm(false); toast("Unsubscribe links use the shared domain again. The AWS resources are being deleted."); }, onError: fail });
  const pending = link.status === "certificate" || link.status === "distribution" || link.status === "removing";

  // Setup and removal run in the background; keep the card current while they do.
  useEffect(() => {
    if (!pending) return;
    const t = setInterval(() => { qc.invalidateQueries({ queryKey: ["domain", domain.id] }); }, 15_000);
    return () => clearInterval(t);
  }, [pending, domain.id, qc]);

  const status = link.status === "active" ? <Pill tone="brand">Active</Pill>
    : link.status === "failed" ? <Pill tone="rose">Failed</Pill>
    : link.status === "removing" ? <Pill>Removing</Pill>
    : link.status ? <Pill tone="amber">Setting up</Pill>
    : <Pill tone="amber">Not set up</Pill>;

  return (
    <Section
      title={<span className="inline-flex items-center gap-2">Link domain {status}</span>}
      description="Unsubscribe links in your campaigns and automations use your own subdomain, served from your AWS account."
      actions={link.host && link.status !== "removing" ? <Button size="sm" variant="ghost" className="text-muted-foreground" onClick={() => setConfirm(true)}>Remove</Button> : undefined}
    >
      {!link.host && (
        <div className="space-y-3 p-5">
          <p className="flex gap-2 rounded-md bg-amber-soft px-3 py-2.5 text-[12.5px] text-amber"><TriangleAlert size={14} className="mt-0.5 shrink-0" />{NO_LINK_DOMAIN_WARNING}</p>
          <p className="text-[12.5px] text-muted-foreground">OpenSES creates a free certificate and a CloudFront distribution in your AWS account (usually within CloudFront's free tier). You add two DNS records; if the domain is in Route 53 in the same account, OpenSES adds them for you.</p>
          <div className="flex flex-wrap items-center gap-2">
            <SubdomainInput value={sub} onChange={setSub} domain={domain.name} placeholder="links" />
            <Button size="sm" onClick={() => start.mutate()} disabled={start.isPending || !/^[a-z0-9]([a-z0-9-]*[a-z0-9])?$/.test(sub.trim())}>{start.isPending ? <Loader2 size={13} className="animate-spin" /> : <ShieldCheck size={13} />} Set up</Button>
          </div>
        </div>
      )}

      {link.host && (
        <div className="space-y-3 p-5 text-[13px]">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="mono">{link.host}</span>
            {pending && link.status !== "removing" && <Button size="sm" variant="outline" onClick={() => check.mutate()} disabled={check.isPending}>{check.isPending ? <Loader2 size={13} className="animate-spin" /> : <RefreshCw size={13} />} Check now</Button>}
          </div>
          {link.status === "active" && <p className="text-[12.5px] text-muted-foreground">Unsubscribe links and one-click unsubscribe headers in this domain's marketing email use <span className="mono">https://{link.host}</span>.</p>}
          {link.status === "removing" && <p className="text-[12.5px] text-muted-foreground">Unsubscribe links already use the shared domain again. CloudFront takes about 15 minutes to disable before the distribution and certificate are deleted.</p>}
          {(link.status === "certificate" || link.status === "distribution") && (
            <ol className="space-y-1.5 text-[12.5px]">
              <li className="flex items-center gap-2"><Dot ok={link.status === "distribution" ? true : "pending"} /> Certificate {link.status === "certificate" ? "waiting for its DNS record" : "issued"}</li>
              <li className="flex items-center gap-2"><Dot ok={link.status === "distribution" ? "pending" : "pending"} className={link.status === "certificate" ? "opacity-40" : ""} /> CloudFront {link.status === "distribution" ? "deploying (5 to 15 minutes) and waiting for the CNAME" : "next"}</li>
            </ol>
          )}
          {link.records.length > 0 && link.status !== "removing" && (
            <div className="overflow-hidden rounded-md border border-border">
              <CardList inset>
                {link.records.map((r) => (
                  <CardRow
                    key={r.purpose}
                    inset
                    className="sm:px-4"
                    leading={<span className="font-code inline-flex w-14 justify-center rounded bg-muted px-1.5 py-0.5 text-[11px] text-foreground/80">{r.type}</span>}
                    title={<CopyValue text={r.name} className="font-code text-[12.5px] font-normal" />}
                    subtitle={<CopyValue text={r.value} className="font-code text-[12px]" />}
                    trailing={<span className="inline-flex items-center gap-1.5 text-[12.5px] text-muted-foreground"><Dot ok={r.ok ? true : "pending"} className="shrink-0" /> <span title={r.ok ? "Found in DNS" : r.auto ? "OpenSES added it in Route 53; waiting for DNS" : "Add this record at your DNS provider"}>{r.ok ? "ok" : r.auto ? "added" : "missing"}</span></span>}
                  />
                ))}
              </CardList>
            </div>
          )}
          {link.error && <p className="flex gap-2 rounded-md bg-rose-soft px-3 py-2.5 text-[12.5px] text-rose"><TriangleAlert size={14} className="mt-0.5 shrink-0" />{link.error}</p>}
          {link.status === "failed" && (
            <div className="flex flex-wrap items-center gap-2">
              <SubdomainInput value={sub} onChange={setSub} domain={domain.name} placeholder="links" />
              <Button size="sm" onClick={() => start.mutate()} disabled={start.isPending}>{start.isPending && <Loader2 size={13} className="animate-spin" />} Try again</Button>
            </div>
          )}
        </div>
      )}
      <ConfirmDialog open={confirm} onOpenChange={setConfirm} title={`Remove ${link.host}?`} description="Unsubscribe links go back to the shared OpenSES domain right away. OpenSES then deletes the CloudFront distribution, the certificate and any Route 53 records it added. Links in emails already sent keep working until the distribution is deleted." label="Remove link domain" onConfirm={() => remove.mutate()} busy={remove.isPending} />
    </Section>
  );
}

/** Shown on the send screens while the current domain has no active link domain. Optional, never blocking. */
export function LinkDomainNotice({ domainId }: { domainId: string }) {
  const { domains } = useDomain();
  const d = domains.find((x) => x.id === domainId);
  if (!d || d.link?.status === "active") return null;
  return (
    <div className="flex items-start gap-2 rounded-lg bg-amber-soft px-3 py-2.5 text-[12.5px] text-amber">
      <TriangleAlert size={14} className="mt-0.5 shrink-0" />
      <span>{NO_LINK_DOMAIN_WARNING} <Link to="/domains/$id" params={{ id: d.id }} className="font-medium underline">Set up a link domain</Link></span>
    </div>
  );
}
