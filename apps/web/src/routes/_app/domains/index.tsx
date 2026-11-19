import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { Plus, Globe, Loader2, Download, CornerDownRight } from "lucide-react";
import { toast } from "sonner";
import { api } from "@/lib/api";
import { useDomain } from "@/lib/domain";
import { compact, relative } from "@/lib/format";
import { cn } from "@/lib/utils";
import { Page, PageHeader, Loading, Empty } from "@/components/page";
import { Dot, Pill } from "@/components/status";
import { Field, Choice, DialogActions, SubdomainInput, isSubdomain } from "@/components/form";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";

type Search = { add?: boolean; aliasOf?: string };
export const Route = createFileRoute("/_app/domains/")({
  validateSearch: (s: Record<string, unknown>): Search => ({ add: s.add === true ? true : undefined, aliasOf: typeof s.aliasOf === "string" && s.aliasOf ? s.aliasOf : undefined }),
  component: DomainsPage,
});

function DomainsPage() {
  const { add, aliasOf } = Route.useSearch();
  const navigate = useNavigate({ from: "/domains/" });
  const { id: currentId } = useDomain();
  const q = useQuery({ queryKey: ["domains"], queryFn: api.domains });
  const setOpen = (v: boolean) => navigate({ search: { add: v ? true : undefined, aliasOf: undefined } });
  // Main domains first, each followed by its aliases.
  const ordered = q.data ? q.data.filter((d) => d.aliasOf === null).flatMap((m) => [m, ...q.data!.filter((a) => a.aliasOf === m.id)]) : [];

  return (
    <Page wide>
      <PageHeader title="Domains" description="Every SES identity OpenSES can send from, one per region. An alias belongs to a main domain and shares its inboxes, contacts and templates, so sends can be spread across several domains." actions={<Button onClick={() => setOpen(true)}><Plus size={14} /> Add domain</Button>} />
      <div className="frame overflow-hidden">
        {!q.data ? <Loading /> : q.data.length === 0 ? <Empty icon={<Globe size={16} />} title="No domains" description="Add one to start sending." action={<Button onClick={() => setOpen(true)}><Plus size={14} /> Add domain</Button>} /> : (
          <table className="w-full text-[13.5px]">
            <thead>
              <tr className="border-b border-border bg-canvas/60 text-left text-[12px] text-muted-foreground">
                <th className="px-5 py-2.5 font-medium">Domain</th><th className="hidden px-3 py-2.5 font-medium md:table-cell">Region</th><th className="px-3 py-2.5 font-medium">Status</th><th className="hidden px-3 py-2.5 font-medium lg:table-cell">DNS</th><th className="hidden px-3 py-2.5 font-medium lg:table-cell">Receiving</th><th className="hidden px-3 py-2.5 font-medium xl:table-cell">Tracking</th><th className="px-3 py-2.5 text-right font-medium">Sent 30d</th><th className="hidden px-5 py-2.5 text-right font-medium md:table-cell">Added</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {ordered.map((d) => (
                <tr key={d.id} className="cursor-pointer hover:bg-canvas" onClick={() => navigate({ to: "/domains/$id", params: { id: d.id } })}>
                  <td className="px-5 py-3">
                    {d.aliasOf ? <span className="inline-flex items-center gap-2 pl-4"><CornerDownRight size={12} className="text-muted-foreground" /><span className="font-medium">{d.name}</span><Pill tone="violet">Alias</Pill></span> : <span className="inline-flex items-center gap-2"><span className="font-medium">{d.name}</span><Pill>Main</Pill></span>}
                    {d.id === currentId && <Pill tone="brand" className="ml-2">current</Pill>}
                  </td>
                  <td className="mono hidden px-3 py-3 text-[12.5px] text-muted-foreground md:table-cell">{d.region}</td>
                  <td className="px-3 py-3"><Pill tone={d.status === "verified" ? "brand" : d.status === "pending" ? "amber" : "rose"}>{d.status}</Pill></td>
                  <td className="hidden px-3 py-3 lg:table-cell">
                    <div className="flex items-center gap-3 text-[12px] text-muted-foreground">
                      <span className="inline-flex items-center gap-1.5"><Dot ok={d.dkim === "verified" ? true : d.dkim === "pending" ? "pending" : false} /> DKIM</span>
                      <span className="inline-flex items-center gap-1.5"><Dot ok={d.mailFrom === "verified" ? true : d.mailFrom === "pending" ? "pending" : false} /> MAIL FROM</span>
                      <span className="inline-flex items-center gap-1.5"><Dot ok={d.dmarc === "ok" ? true : "pending"} /> DMARC</span>
                    </div>
                  </td>
                  <td className="hidden px-3 py-3 lg:table-cell"><span className={cn("text-[12.5px]", d.inbound ? "text-foreground" : "text-muted-foreground")}>{d.inbound ? "On" : "Off"}</span></td>
                  <td className="hidden px-3 py-3 xl:table-cell"><span className={cn("text-[12.5px]", d.tracking ? "text-foreground" : "text-muted-foreground")}>{d.tracking ? "On" : "Off"}</span></td>
                  <td className="px-3 py-3 text-right">{d.sent30d ? compact(d.sent30d) : <span className="text-muted-foreground">—</span>}</td>
                  <td className="hidden px-5 py-3 text-right text-muted-foreground md:table-cell">{relative(d.createdAt)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
      <p className="mt-3 text-[12px] text-muted-foreground">Removing a domain here never deletes the identity in SES.</p>
      <AddDomainDialog open={!!add} onOpenChange={setOpen} aliasOf={aliasOf} />
    </Page>
  );
}

const STANDALONE = "__standalone__";
export function AddDomainDialog({ open, onOpenChange, aliasOf: presetAlias }: { open: boolean; onOpenChange: (v: boolean) => void; aliasOf?: string }) {
  const qc = useQueryClient();
  const navigate = useNavigate();
  const [mode, setMode] = useState<"import" | "new">("new");
  const [picked, setPicked] = useState<{ name: string; region: string } | null>(null);
  const [filter, setFilter] = useState("");
  const [name, setName] = useState("");
  const [region, setRegion] = useState("");
  const [aliasOf, setAliasOf] = useState<string>(STANDALONE);
  const [receive, setReceive] = useState<"off" | "apex" | "sub">("off");
  const [sub, setSub] = useState("mail");
  useEffect(() => { if (open) { setMode("new"); setPicked(null); setFilter(""); setName(""); setAliasOf(presetAlias ?? STANDALONE); setReceive("off"); setSub("mail"); } }, [open, presetAlias]);
  const ids = useQuery({ queryKey: ["sesIdentities"], queryFn: api.sesIdentities, enabled: open && mode === "import" });
  // An identity can exist in several regions, so a row is a name and a region together.
  const importable = ids.data?.filter((d) => !d.added) ?? [];
  const shown = importable.filter((d) => `${d.name} ${d.region}`.includes(filter.trim().toLowerCase()));
  // Only regions the account has enabled (Settings › AWS) can hold a domain.
  const conn = useQuery({ queryKey: ["connection"], queryFn: api.connection, enabled: open });
  const regions = conn.data?.regions.filter((r) => r.enabled && r.status === "ready") ?? [];
  useEffect(() => { if (regions.length && !regions.some((r) => r.id === region)) setRegion(regions[0]!.id); }, [regions, region]);
  const domains = useQuery({ queryKey: ["domains"], queryFn: api.domains, enabled: open });
  const mains = domains.data?.filter((d) => d.aliasOf === null) ?? [];
  const main = mains.find((m) => m.id === aliasOf);
  const inboxes = useQuery({ queryKey: ["inboxes", aliasOf], queryFn: () => api.inboxes(aliasOf), enabled: open && !!main });
  const domainName = mode === "import" ? picked?.name ?? "" : name.trim().toLowerCase();
  const add = useMutation({
    mutationFn: async () => {
      const d = await api.addDomain(domainName, mode === "import" ? picked!.region : region, main?.id ?? null, receive === "sub" ? sub.trim() : null);
      if (receive === "off") return d;
      // The domain exists either way; receiving can be retried from its page.
      return api.updateDomain(d.id, { inbound: true }).catch((e: Error) => { toast.error(`${d.name} was added, but receiving could not be turned on: ${e.message}`); return d; });
    },
    onSuccess: (d) => { qc.invalidateQueries({ queryKey: ["domains"] }); qc.invalidateQueries({ queryKey: ["inboxes"] }); qc.invalidateQueries({ queryKey: ["senderGroups"] }); onOpenChange(false); toast.success(mode === "import" ? `${d.name} imported` : `${d.name} created in SES ${d.region}. Add the DNS records.`); navigate({ to: "/domains/$id", params: { id: d.id } }); },
  });
  const valid = (mode === "import" ? !!picked : !!region && /^[a-z0-9.-]+\.[a-z]{2,}$/i.test(name.trim())) && (receive !== "sub" || isSubdomain(sub));

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-[520px]">
        <DialogHeader><DialogTitle>Add domain</DialogTitle><DialogDescription>Import an identity that already exists in your SES, or create a new one.</DialogDescription></DialogHeader>
        <div className="space-y-4">
          <Choice cols={2} value={mode} onChange={setMode} options={[
            { id: "new", title: "New domain", description: "We create the identity and show the DNS records.", icon: <Plus size={15} /> },
            { id: "import", title: "Import from SES", description: "Identities already verified elsewhere.", icon: <Download size={15} /> },
          ]} />
          {mode === "new" ? (
            <div className="grid gap-3 sm:grid-cols-[1fr_200px]">
              <Field label="Domain" hint="A subdomain like mail.acme.com keeps the root domain's reputation separate."><Input value={name} onChange={(e) => setName(e.target.value)} placeholder="mail.acme.com" className="h-9" autoFocus /></Field>
              <Field label="Region" hint={conn.data && regions.length === 0 ? <>No region enabled yet. <Link to="/settings" search={{ tab: "aws" }} className="underline">Enable one in Settings</Link>.</> : "Where SES sends from."}><Select value={region} onValueChange={setRegion} disabled={regions.length === 0}><SelectTrigger className="h-9"><SelectValue placeholder={conn.data ? "No region enabled" : "Loading…"} /></SelectTrigger><SelectContent>{regions.map((r) => <SelectItem key={r.id} value={r.id}>{r.label}</SelectItem>)}</SelectContent></Select></Field>
            </div>
          ) : (
            <div className="space-y-2">
              {importable.length > 6 && <Input value={filter} onChange={(e) => setFilter(e.target.value)} placeholder="Search identities" aria-label="Search identities" className="h-9" />}
              <div className="max-h-64 divide-y divide-border overflow-y-auto rounded-lg border border-border">
                {!ids.data ? <div className="flex items-center gap-2 px-4 py-6 text-[13px] text-muted-foreground"><Loader2 size={14} className="animate-spin" /> Listing identities in your enabled regions…</div> : importable.length === 0 ? <div className="px-4 py-6 text-center text-[13px] text-muted-foreground">Every identity is already added.</div> : shown.length === 0 ? <div className="px-4 py-6 text-center text-[13px] text-muted-foreground">No identity matches “{filter.trim()}”.</div> : shown.map((d) => {
                  const on = picked?.name === d.name && picked.region === d.region;
                  return (
                    <label key={`${d.region}/${d.name}`} className={cn("flex cursor-pointer items-center gap-3 px-4 py-2.5 text-[13.5px]", on && "bg-canvas")}>
                      <input type="radio" name="identity" checked={on} onChange={() => setPicked({ name: d.name, region: d.region })} className="accent-foreground" />
                      <Dot ok={d.status === "verified" ? true : "pending"} />
                      <span className="min-w-0 truncate font-medium">{d.name}</span>
                      <span className="mono text-[12px] text-muted-foreground">{d.region}</span>
                      <span className="ml-auto shrink-0 text-[12px] text-muted-foreground">{d.status === "verified" ? "DKIM verified" : "Pending"}</span>
                    </label>
                  );
                })}
              </div>
            </div>
          )}
          <Field label="Receiving" hint={receive === "sub" ? `Mail to ${sub.trim() || "mail"}.${domainName || "yourdomain.com"} lands in OpenSES. The MX record of ${domainName || "the domain"} is not touched, so Google Workspace or Microsoft 365 keeps working there, and replies to mail you send from OpenSES still come back here.` : receive === "apex" ? `The MX record of ${domainName || "the domain"} will point at SES. Pick a subdomain if the domain already has a mailbox provider.` : "You can turn receiving on later from the domain's page."}>
            <div className="flex flex-col gap-2 sm:flex-row">
              <Select value={receive} onValueChange={(v) => setReceive(v as typeof receive)}><SelectTrigger className="h-9 sm:w-[210px]"><SelectValue /></SelectTrigger><SelectContent><SelectItem value="off">Off for now</SelectItem><SelectItem value="apex">On the domain itself</SelectItem><SelectItem value="sub">On a subdomain</SelectItem></SelectContent></Select>
              {receive === "sub" && <SubdomainInput value={sub} onChange={setSub} domain={domainName} />}
            </div>
          </Field>
          <Field label="Workspace" hint={main ? "Aliases share the main domain's inboxes, contacts, segments, templates and sequences. Sends can rotate across the main domain and its aliases." : "A separate domain has its own inboxes, contacts and templates."}>
            <Select value={aliasOf} onValueChange={setAliasOf}><SelectTrigger className="h-9"><SelectValue /></SelectTrigger><SelectContent><SelectItem value={STANDALONE}>Separate domain</SelectItem>{mains.map((m) => <SelectItem key={m.id} value={m.id}>Alias of {m.name}</SelectItem>)}</SelectContent></Select>
          </Field>
          {main && inboxes.data && inboxes.data.length > 0 && (
            <div className="rounded-lg border border-border bg-canvas px-3.5 py-2.5 text-[12.5px]">
              <div className="font-medium">Addresses created automatically</div>
              <div className="mt-1 text-muted-foreground">The same inbox usernames as {main.name}: {inboxes.data.map((i) => `${i.address.split("@")[0]}@${mode === "new" && name.trim() ? name.trim().toLowerCase() : picked?.name ?? "…"}`).join(", ")}. Replies to any of them land in the same inbox.</div>
            </div>
          )}
        </div>
        <DialogActions onCancel={() => onOpenChange(false)} onSubmit={() => add.mutate()} label={mode === "import" ? "Import" : main ? "Add alias" : "Add domain"} busy={add.isPending} disabled={!valid} />
      </DialogContent>
    </Dialog>
  );
}
