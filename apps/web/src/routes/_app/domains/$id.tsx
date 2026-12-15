import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { ArrowLeft, RefreshCw, Trash2, Loader2, Inbox, Check, MousePointerClick, Plus, CornerDownRight, Link2 } from "lucide-react";
import { toast } from "sonner";
import { api } from "@/lib/api";
import { useDomain, setDomainId } from "@/lib/domain";
import type { Domain } from "@/lib/types";
import { compact, dateOnly } from "@/lib/format";
import { Page, PageTabs, Section, Kv, Loading, CardList, CardRow } from "@/components/page";
import { LinkDomainSection } from "@/components/link-domain";
import { Dot, Pill } from "@/components/status";
import { Field, ConfirmDialog, SubdomainInput, isSubdomain } from "@/components/form";
import { Button } from "@/components/ui/button";
import { CopyValue } from "@/components/copy-value";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";

export const Route = createFileRoute("/_app/domains/$id")({ component: DomainDetail });

const GROUP_HELP: Record<string, string> = {
  DKIM: "One TXT record with your 2048-bit public key. OpenSES keeps the private key encrypted and signs through SES.",
  "MAIL FROM": "Aligns the envelope sender with your domain for DMARC.",
  DMARC: "Recommended. Start with p=none and tighten later.",
  Receiving: "Routes inbound mail for the receiving domain to SES and your inboxes.",
  Tracking: "Opens and clicks go through this hostname instead of ours.",
};

function DomainDetail() {
  const { id } = Route.useParams();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const { id: currentId } = useDomain();
  const q = useQuery({ queryKey: ["domain", id], queryFn: () => api.domain(id) });
  const all = useQuery({ queryKey: ["domains"], queryFn: api.domains });
  const inboxes = useQuery({ queryKey: ["inboxes", q.data?.aliasOf ?? id], queryFn: () => api.inboxes(q.data?.aliasOf ?? id), enabled: !!q.data });
  const inv = () => { qc.invalidateQueries({ queryKey: ["domain", id] }); qc.invalidateQueries({ queryKey: ["domains"] }); qc.invalidateQueries({ queryKey: ["inboxes"] }); qc.invalidateQueries({ queryKey: ["senderGroups"] }); };
  const setAlias = useMutation({ mutationFn: (aliasOf: string | null) => api.setAliasOf(id, aliasOf), onSuccess: (d) => { inv(); toast.success(d.aliasOf ? `${d.name} is now an alias. Inbox addresses were created.` : `${d.name} is a separate domain again.`); } });
  const verify = useMutation({ mutationFn: () => api.verifyDomain(id), onSuccess: (d) => { inv(); toast(d.status === "verified" ? "All records verified" : "Still waiting on DNS. Propagation can take up to an hour."); } });
  const update = useMutation({ mutationFn: (patch: Partial<Pick<Domain, "fromName" | "tracking" | "inbound" | "inboundSubdomain">>) => api.updateDomain(id, patch), onSuccess: (saved, patch) => {
    inv();
    if (patch.inboundSubdomain !== undefined) { setRecv(null); toast.success(saved.inbound ? `Receiving moved to ${saved.inboundDomain}. Publish its MX record.` : `Mail will be received on ${saved.inboundDomain} once receiving is on.`); }
    else if (patch.inbound === true) toast.success("Receipt rule created in your account. Publish the MX record to start receiving.");
    else if (patch.inbound === false) toast("Receipt rule removed. Existing inboxes keep their history.");
    else if (patch.tracking === true) toast.success(`Tracking on. Add the t.${q.data?.name} CNAME.`);
    else if (patch.tracking === false) toast("Tracking off. Links are sent as they are.");
    else toast.success("Saved");
  } });
  const remove = useMutation({ mutationFn: () => api.removeDomain(id), onSuccess: () => { qc.invalidateQueries({ queryKey: ["domains"] }); navigate({ to: "/domains", search: { add: undefined } }); toast.success("Domain removed from OpenSES. The SES identity was left in place."); } });
  const [fromName, setFromName] = useState<string | null>(null);
  const [del, setDel] = useState(false);
  const [tab, setTab] = useState<"dns" | "aliases" | "settings">("dns");
  /** Unsaved edit of where mail is received; null shows what is saved. */
  const [recv, setRecv] = useState<{ on: "apex" | "sub"; sub: string } | null>(null);
  const d = q.data;
  if (!d) return <Page><Loading /></Page>;
  const groups = ["DKIM", "MAIL FROM", "DMARC", "Receiving", "Tracking"].map((g) => ({ g, rows: d.records.filter((r) => r.purpose === g) })).filter((x) => x.rows.length);
  const missing = d.records.filter((r) => r.status !== "ok").length;
  const main = d.aliasOf ? all.data?.find((x) => x.id === d.aliasOf) : undefined;
  const aliases = all.data?.filter((x) => x.aliasOf === d.id) ?? [];
  const mains = all.data?.filter((x) => x.aliasOf === null && x.id !== d.id) ?? [];
  const recvNow = recv ?? { on: d.inboundSubdomain ? "sub" as const : "apex" as const, sub: d.inboundSubdomain ?? "mail" };
  const recvChanged = (recvNow.on === "sub" ? recvNow.sub.trim() : null) !== d.inboundSubdomain;
  const aliasAddresses = inboxes.data?.flatMap((i) => i.aliases.filter((a) => a.domainId === d.id).map((a) => ({ address: a.address, inbox: i }))) ?? [];

  return (
    <Page wide>
      <Button asChild variant="ghost" size="sm" className="-ml-2 mb-4 h-8 text-muted-foreground"><Link to="/domains" search={{ add: undefined }}><ArrowLeft size={14} /> Domains</Link></Button>
      <div className="mb-6 flex flex-wrap items-start justify-between gap-4">
        <div>
          <div className="flex items-center gap-2.5"><h1 className="text-[20px] font-semibold tracking-[-0.02em]">{d.name}</h1><Pill tone={d.status === "verified" ? "brand" : d.status === "pending" ? "amber" : "rose"}>{d.status}</Pill>{main ? <Pill tone="violet">Alias of <Link to="/domains/$id" params={{ id: main.id }} className="underline">{main.name}</Link></Pill> : <Pill>Main{aliases.length ? ` · ${aliases.length} alias${aliases.length === 1 ? "" : "es"}` : ""}</Pill>}{d.id === currentId && <Pill tone="brand">current</Pill>}</div>
          <p className="mt-1 text-[13.5px] text-muted-foreground">SES identity in <span className="font-code">{d.region}</span> · added {dateOnly(d.createdAt)}{missing ? ` · ${missing} record${missing > 1 ? "s" : ""} missing` : " · all records verified"}</p>
        </div>
        <div className="flex flex-wrap gap-2">
          {!main && d.id !== currentId && <Button size="sm" onClick={() => { setDomainId(d.id); navigate({ to: "/" }); }}><Check size={13} /> Use this domain</Button>}
          {main && <Button size="sm" variant="outline" onClick={() => { setDomainId(main.id); navigate({ to: "/" }); }}><Check size={13} /> Open {main.name}</Button>}
          <Button variant="outline" size="sm" onClick={() => verify.mutate()} disabled={verify.isPending}>{verify.isPending ? <Loader2 size={13} className="animate-spin" /> : <RefreshCw size={13} />} Check DNS</Button>
        </div>
      </div>

      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_340px]">
        <div className="space-y-4">
          <PageTabs value={tab} onChange={setTab} tabs={[{ id: "dns", label: "DNS records", count: groups.reduce((n, x) => n + x.rows.length, 0) }, { id: "aliases", label: main ? "Addresses" : "Aliases", count: main ? aliasAddresses.length : aliases.length }, { id: "settings", label: "Settings" }]} />
          {tab === "dns" && <>
          {groups.map(({ g, rows }) => (
            <Section key={g} title={g} description={GROUP_HELP[g]}>
              <CardList inset>
                {rows.map((r, i) => (
                  <CardRow
                    key={i}
                    inset
                    leading={<span className="font-code inline-flex w-14 justify-center rounded bg-muted px-1.5 py-0.5 text-[11px] text-foreground/80">{r.type}</span>}
                    title={<CopyValue text={r.name} className="font-code text-[12.5px] font-normal" />}
                    subtitle={<CopyValue text={r.value} className="font-code text-[12px]" />}
                    trailing={<span className="inline-flex items-center gap-1.5 text-[12.5px] text-muted-foreground"><Dot ok={r.status === "ok" ? true : r.status === "missing" ? "pending" : false} /> {r.status}</span>}
                  />
                ))}
              </CardList>
            </Section>
          ))}
          {!main && <LinkDomainSection domain={d} />}
          </>}
          {tab === "aliases" && !main && (
            <Section title="Aliases" description="Other domains that share this one's inboxes, contacts and templates." actions={<Button size="sm" variant="outline" onClick={() => navigate({ to: "/domains", search: { add: true, aliasOf: d.id } })}><Plus size={13} /> Add alias</Button>}>
              {aliases.length === 0 ? <div className="px-5 py-4 text-[12.5px] text-muted-foreground">No aliases yet. Add one to spread campaigns and automations across several domains and keep each domain's reputation healthy.</div> : (
                <ul className="divide-y divide-border">
                  {aliases.map((a) => (
                    <li key={a.id} className="flex items-center gap-3 px-5 py-2.5 text-[13px]">
                      <CornerDownRight size={12} className="text-muted-foreground" />
                      <Link to="/domains/$id" params={{ id: a.id }} className="font-medium hover:underline">{a.name}</Link>
                      <Dot ok={a.status === "verified" ? true : "pending"} />
                      <span className="ml-auto text-[12px] text-muted-foreground">{(inboxes.data?.length ?? 0)} addresses · {a.sent30d ? compact(a.sent30d) + " sent" : "—"}</span>
                    </li>
                  ))}
                </ul>
              )}
            </Section>
          )}
          {tab === "aliases" && main && (
            <Section title="Addresses on this alias" description={`Mirrors every inbox of ${main.name}. Replies land in the main inbox.`}>
              {aliasAddresses.length === 0 ? <div className="px-5 py-4 text-[12.5px] text-muted-foreground">{main.name} has no inboxes yet.</div> : (
                <ul className="divide-y divide-border">
                  {aliasAddresses.map((a) => <li key={a.address} className="flex items-center gap-3 px-5 py-2.5 text-[13px]"><Link2 size={12} className="text-muted-foreground" /><span className="font-code">{a.address}</span><span className="ml-auto text-[12px] text-muted-foreground">→ {a.inbox.address}</span></li>)}
                </ul>
              )}
            </Section>
          )}
          {tab === "settings" && <Section title="Settings">
            <div className="border-b border-border p-5">
              <Field label="Workspace" hint={main ? "Detaching keeps the domain and removes its mirrored addresses." : aliases.length ? "A main domain with aliases cannot become an alias itself." : "Make this domain an alias to share inboxes, contacts and templates with another domain."}>
                <Select value={d.aliasOf ?? "__main__"} onValueChange={(v) => setAlias.mutate(v === "__main__" ? null : v)} disabled={aliases.length > 0 || setAlias.isPending}><SelectTrigger className="h-9"><SelectValue /></SelectTrigger><SelectContent><SelectItem value="__main__">Separate domain</SelectItem>{mains.map((m) => <SelectItem key={m.id} value={m.id}>Alias of {m.name}</SelectItem>)}</SelectContent></Select>
              </Field>
            </div>
            <div className="p-5">
              <Field label="Default from name" hint="Used when a send gives only an address.">
                <div className="flex gap-2">
                  <Input value={fromName ?? d.fromName} onChange={(e) => setFromName(e.target.value)} className="h-9" />
                  <Button size="sm" className="h-9" disabled={fromName === null || fromName === d.fromName || update.isPending} onClick={() => update.mutate({ fromName: fromName! }, { onSuccess: () => setFromName(null) })}>Save</Button>
                </div>
              </Field>
            </div>
            <div className="flex items-start justify-between gap-4 border-t border-border px-5 py-3.5">
              <div><div className="flex items-center gap-2 text-[13.5px] font-medium"><MousePointerClick size={14} className={d.tracking ? "text-brand" : "text-muted-foreground"} /> Open and click tracking</div><div className="mt-0.5 text-[12.5px] text-muted-foreground">Adds a pixel and rewrites links through <span className="font-code">t.{d.name}</span>. Turning it on adds a CNAME to the records above.</div></div>
              <Switch checked={d.tracking} onCheckedChange={(v) => update.mutate({ tracking: v })} />
            </div>
            <div className="flex items-start justify-between gap-4 border-t border-border px-5 py-3.5">
              <div><div className="flex items-center gap-2 text-[13.5px] font-medium"><Inbox size={14} className={d.inbound ? "text-brand" : "text-muted-foreground"} /> Receiving</div><div className="mt-0.5 text-[12.5px] text-muted-foreground">Creates a receipt rule in SES and adds an MX record. Mail to any address at {d.inboundDomain} lands in your <Link to="/mailbox" search={{}} className="underline">inboxes</Link>; messages stay in your S3.</div></div>
              <Switch checked={d.inbound} onCheckedChange={(v) => update.mutate({ inbound: v })} />
            </div>
            <div className="border-t border-border p-5">
              <Field label="Receive on" hint={recvNow.on === "sub" ? <>The MX record of {d.name} is not touched, so a mailbox provider such as Google Workspace keeps working there. Inboxes still send from <span className="font-code">name@{d.name}</span>, with Reply-To <span className="font-code">name@{recvNow.sub.trim() || "mail"}.{d.name}</span> so replies come back here.</> : <>The MX record of {d.name} {d.inbound ? "points" : "will point"} at SES. Pick a subdomain if {d.name} already has a mailbox provider.</>}>
                <div className="space-y-2">
                  <Select value={recvNow.on} onValueChange={(v) => setRecv({ ...recvNow, on: v as "apex" | "sub" })}><SelectTrigger className="h-9 w-full"><SelectValue /></SelectTrigger><SelectContent><SelectItem value="apex">The domain itself</SelectItem><SelectItem value="sub">A subdomain</SelectItem></SelectContent></Select>
                  {recvNow.on === "sub" && <SubdomainInput value={recvNow.sub} onChange={(v) => setRecv({ ...recvNow, sub: v })} domain={d.name} />}
                  {recvChanged && (
                    <div className="flex gap-2">
                      <Button size="sm" disabled={update.isPending || (recvNow.on === "sub" && !isSubdomain(recvNow.sub))} onClick={() => update.mutate({ inboundSubdomain: recvNow.on === "sub" ? recvNow.sub.trim() : null })}>Save</Button>
                      <Button size="sm" variant="ghost" onClick={() => setRecv(null)}>Cancel</Button>
                    </div>
                  )}
                </div>
              </Field>
            </div>
          </Section>}
        </div>

        <div className="space-y-4">
          <Section title="Details">
            <div className="divide-y divide-border px-5">
              <Kv k="Sent, 30 days" v={d.sent30d ? compact(d.sent30d) : "—"} />
              <Kv k="DKIM" v={d.dkim} />
              <Kv k="MAIL FROM" v={d.mailFrom === "verified" && d.mailFromDomain ? d.mailFromDomain : d.mailFrom.replace("_", " ")} mono />
              <Kv k="DMARC" v={d.dmarc} />
              <Kv k="Config set" v={d.configSet ?? "—"} mono />
              <Kv k="Added" v={dateOnly(d.createdAt)} />
            </div>
          </Section>
          <div className="frame flex items-center justify-between gap-3 px-5 py-3.5">
            <div className="text-[12.5px] text-muted-foreground">Remove from OpenSES. The identity in SES stays.</div>
            <Button variant="outline" size="sm" className="text-rose hover:text-rose" onClick={() => setDel(true)}><Trash2 size={13} /> Remove</Button>
          </div>
        </div>
      </div>
      <ConfirmDialog open={del} onOpenChange={setDel} title={`Remove ${d.name}?`} description={main ? "Its mirrored addresses are removed from the main domain's inboxes and it leaves every running send. The SES identity and your DNS records are not touched." : `Its emails, inboxes, contacts, automations and templates${aliases.length ? ` and its ${aliases.length} alias${aliases.length === 1 ? "" : "es"}` : ""} are deleted from OpenSES. The SES identity and your DNS records are not touched.`} confirmWord={d.name} label="Remove domain" onConfirm={() => remove.mutate()} busy={remove.isPending} />
    </Page>
  );
}
