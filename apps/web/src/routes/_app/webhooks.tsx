import { createFileRoute } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { Plus, Trash2, Webhook as WebhookIcon, Copy, Pencil, RotateCw, Send } from "lucide-react";
import { toast } from "sonner";
import { api } from "@/lib/api";
import type { EventType, Webhook } from "@/lib/types";
import { relative, time } from "@/lib/format";
import { cn } from "@/lib/utils";
import { Page, PageHeader, Loading, Section, Code, Empty } from "@/components/page";
import { Pill, EVENT_META } from "@/components/status";
import { Field, Chips, DialogActions, ConfirmDialog } from "@/components/form";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";

export const Route = createFileRoute("/_app/webhooks")({ component: WebhooksPage });
const ALL: EventType[] = ["send", "delivery", "bounce", "complaint", "reject", "delivery_delay", "rendering_failure", "open", "click", "subscription", "received"];

function WebhooksPage() {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["webhooks"], queryFn: api.webhooks });
  const [sel, setSel] = useState<string | null>(null);
  const [dialog, setDialog] = useState<{ open: boolean; webhook?: Webhook }>({ open: false });
  const [del, setDel] = useState(false);
  const [rotate, setRotate] = useState(false);
  const inv = () => qc.invalidateQueries({ queryKey: ["webhooks"] });
  const toggle = useMutation({ mutationFn: (id: string) => api.toggleWebhook(id), onSuccess: inv });
  const remove = useMutation({ mutationFn: (id: string) => api.removeWebhook(id), onSuccess: () => { inv(); setSel(null); setDel(false); toast.success("Endpoint deleted"); } });
  const rot = useMutation({ mutationFn: (id: string) => api.rotateWebhookSecret(id), onSuccess: (secret) => { inv(); setRotate(false); toast.success(`New secret: ${secret}. Update your verifier; the old one stops working now.`); } });
  const replay = useMutation({ mutationFn: (v: { whId: string; id: string }) => api.replayDelivery(v.whId, v.id), onSuccess: () => { inv(); toast.success("Replayed: 200"); } });
  const test = useMutation({ mutationFn: (id: string) => api.testWebhook(id), onSuccess: () => { inv(); toast.success("Test event delivered: 200 in 142 ms"); } });
  const w = q.data?.find((x) => x.id === (sel ?? q.data?.[0]?.id));

  return (
    <Page wide>
      <PageHeader title="Webhooks" description="Every SES event, normalised and signed, delivered to your endpoint with retries. Account-wide. The payload carries the domain." actions={<Button onClick={() => setDialog({ open: true })}><Plus size={14} /> Add endpoint</Button>} />
      {q.data && q.data.length === 0 ? (
        <div className="frame"><Empty icon={<WebhookIcon size={16} />} title="No endpoints yet" description="Get delivery, bounce and complaint events pushed to your API." action={<Button onClick={() => setDialog({ open: true })}><Plus size={14} /> Add endpoint</Button>} /></div>
      ) : (
        <div className="grid gap-4 lg:grid-cols-[340px_minmax(0,1fr)]">
          <div className="frame overflow-hidden self-start">
            {!q.data ? <Loading rows={3} /> : (
              <ul className="divide-y divide-border">
                {q.data.map((x) => {
                  const fails = x.deliveries.filter((d) => d.status >= 400).length;
                  return (
                    <li key={x.id}>
                      <button onClick={() => setSel(x.id)} className={cn("flex w-full items-start gap-3 px-4 py-3 text-left hover:bg-canvas", w?.id === x.id && "bg-canvas")}>
                        <span className={cn("mt-1.5 h-2 w-2 shrink-0 rounded-full", !x.active ? "bg-neutral-300" : fails ? "bg-rose" : "bg-brand")} />
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-[13px] font-medium">{x.description || x.url.replace(/^https?:\/\//, "")}</span>
                          <span className="mono block truncate text-[11.5px] text-muted-foreground">{x.url.replace(/^https?:\/\//, "")}</span>
                          <span className="block text-[12px] text-muted-foreground">{x.events.length} events · {x.active ? (fails ? `${fails} failing` : "healthy") : "paused"}</span>
                        </span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
          {w && (
            <div className="space-y-4">
              <Section
                title={<span><span className="block">{w.description || "Endpoint"}</span><span className="mono block text-[12px] font-normal break-all text-muted-foreground">{w.url}</span></span>}
                actions={<div className="flex items-center gap-2"><span className="text-[12px] text-muted-foreground">{w.active ? "Active" : "Paused"}</span><Switch checked={w.active} onCheckedChange={() => toggle.mutate(w.id)} /><Button variant="outline" size="sm" className="h-7" onClick={() => setDialog({ open: true, webhook: w })}><Pencil size={12} /> Edit</Button><Button variant="ghost" size="icon" className="h-7 w-7 text-muted-foreground hover:text-rose" onClick={() => setDel(true)}><Trash2 size={13} /></Button></div>}
              >
                <div className="grid gap-4 p-5 sm:grid-cols-2">
                  <div>
                    <div className="mb-2 text-[12px] font-medium text-muted-foreground">Events</div>
                    <div className="flex flex-wrap gap-1.5">{w.events.map((e) => <span key={e} className="mono rounded bg-muted px-1.5 py-0.5 text-[11.5px]">email.{e}</span>)}</div>
                  </div>
                  <div>
                    <div className="mb-2 text-[12px] font-medium text-muted-foreground">Signing secret</div>
                    <div className="flex items-center gap-1"><code className="mono min-w-0 rounded bg-muted px-2 py-1 text-[12px] break-all">{w.secret}</code><Button variant="ghost" size="icon" className="h-7 w-7" onClick={() => { navigator.clipboard?.writeText(w.secret); toast.success("Copied"); }}><Copy size={12} /></Button><Button variant="ghost" size="icon" className="h-7 w-7" title="Rotate" onClick={() => setRotate(true)}><RotateCw size={12} /></Button></div>
                    <div className="mt-1 text-[11.5px] text-muted-foreground">Verify <span className="mono">X-OpenSES-Signature</span> (HMAC-SHA256). Created {relative(w.createdAt)}.</div>
                  </div>
                </div>
              </Section>
              <Section title="Recent deliveries" description="Retried 5 times with backoff on non-2xx. Deduplicate on the X-OpenSES-Delivery header." actions={<Button variant="outline" size="sm" onClick={() => test.mutate(w.id)} disabled={test.isPending}><Send size={12} /> Send test</Button>}>
                {w.deliveries.length === 0 ? <div className="px-5 py-6 text-[13px] text-muted-foreground">No deliveries yet. Send a test to see one.</div> : (
                  <table className="w-full text-[12.5px]">
                    <thead><tr className="border-b border-border text-left text-[11.5px] text-muted-foreground"><th className="px-5 py-2 font-medium">Event</th><th className="px-3 py-2 font-medium">Status</th><th className="px-3 py-2 font-medium">Attempt</th><th className="px-3 py-2 font-medium">Duration</th><th className="px-3 py-2 text-right font-medium">Time</th><th className="px-5 py-2"></th></tr></thead>
                    <tbody className="divide-y divide-border">
                      {w.deliveries.map((d) => (
                        <tr key={d.id} className="hover:bg-canvas">
                          <td className="mono px-5 py-2">email.{d.event}</td>
                          <td className="px-3 py-2"><Pill tone={d.status < 300 ? "brand" : "rose"}>{d.status}</Pill></td>
                          <td className="px-3 py-2 text-muted-foreground">{d.attempt}</td>
                          <td className="px-3 py-2 text-muted-foreground">{d.durationMs} ms</td>
                          <td className="mono px-3 py-2 text-right text-muted-foreground">{time(d.at)}</td>
                          <td className="px-5 py-2 text-right"><Button variant="ghost" size="sm" className="h-6 px-2 text-[11.5px] text-muted-foreground" onClick={() => replay.mutate({ whId: w.id, id: d.id })} disabled={replay.isPending}>Replay</Button></td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </Section>
              <Section title="Payload">
                <div className="p-4"><Code>{`{
  "id": "evt_01j9…",
  "type": "email.delivery",
  "created_at": "2026-11-05T14:30:12Z",
  "data": {
    "email_id": "em_8f2a…",
    "domain": "acme.com",
    "to": "olivia@example.com",
    "from": "hi@acme.com",
    "subject": "Welcome to Acme",
    "tags": { "flow": "welcome" },
    "smtp_response": "250 2.0.0 OK",
    "region": "us-west-1"
  }
}`}</Code>
                  {w.events.includes("received") && (
                    <>
                      <p className="mt-4 mb-2 text-[12.5px] text-muted-foreground"><span className="mono text-foreground">email.received</span> · Process inbound mail in your app without using the Inbox.</p>
                      <Code>{`{
  "id": "evt_01ja…",
  "type": "email.received",
  "created_at": "2026-11-05T14:31:40Z",
  "data": {
    "email_id": "em_c0de…",
    "domain": "acme.com",
    "inbox": "support@acme.com",
    "from": "olivia@example.com",
    "subject": "Can't log in after password reset",
    "text": "I reset my password this morning but…",
    "html_url": "https://s3.us-west-1.amazonaws.com/openses-inbound-…?X-Amz-Signature=…",
    "attachments": [{ "filename": "screenshot.png", "size": 48210, "content_type": "image/png", "url": "https://…" }],
    "thread_id": "thr_b740…"
  }
}`}</Code>
                    </>
                  )}
                </div>
              </Section>
            </div>
          )}
        </div>
      )}

      <WebhookDialog open={dialog.open} webhook={dialog.webhook} onOpenChange={(v) => setDialog({ open: v, webhook: v ? dialog.webhook : undefined })} onSaved={(id) => { inv(); setSel(id); }} />
      <ConfirmDialog open={del} onOpenChange={setDel} title="Delete this endpoint?" description="Pending retries are dropped. Nothing else changes." onConfirm={() => w && remove.mutate(w.id)} busy={remove.isPending} />
      <ConfirmDialog open={rotate} onOpenChange={setRotate} title="Rotate the signing secret?" description="The old secret stops working immediately. Deliveries fail verification on your side until you update it." label="Rotate" onConfirm={() => w && rot.mutate(w.id)} busy={rot.isPending} />
      <div className="mt-6 flex items-center gap-2 text-[12px] text-muted-foreground"><WebhookIcon size={12} /> Prefer polling? The same events are at <span className="mono">GET /v1/events</span>.</div>
    </Page>
  );
}

function WebhookDialog({ open, onOpenChange, webhook, onSaved }: { open: boolean; onOpenChange: (v: boolean) => void; webhook?: Webhook; onSaved: (id: string) => void }) {
  const [f, setF] = useState({ url: "", description: "", events: ["delivery", "bounce", "complaint"] as EventType[] });
  useEffect(() => {
    if (!open) return;
    if (webhook) setF({ url: webhook.url, description: webhook.description, events: webhook.events });
    else setF({ url: "", description: "", events: ["delivery", "bounce", "complaint"] });
  }, [open, webhook]);
  const save = useMutation({
    mutationFn: () => api.saveWebhook({ id: webhook?.id, url: f.url.trim(), description: f.description.trim(), events: f.events }),
    onSuccess: (w) => { onSaved(w.id); onOpenChange(false); toast.success(webhook ? "Endpoint saved" : "Endpoint created. Copy the signing secret from the detail."); },
  });
  // Production endpoints must be https; a local receiver is fine while developing.
  const valid = (/^https:\/\/.+/.test(f.url.trim()) || (import.meta.env.DEV && /^http:\/\/(localhost|127\.0\.0\.1)[:/]/.test(f.url.trim()))) && f.events.length > 0;
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-[520px]">
        <DialogHeader><DialogTitle>{webhook ? "Edit endpoint" : "Add endpoint"}</DialogTitle><DialogDescription>We POST JSON with a signature header. Respond 2xx within 10 seconds.</DialogDescription></DialogHeader>
        <div className="space-y-4">
          <Field label="URL"><Input value={f.url} onChange={(e) => setF({ ...f, url: e.target.value })} placeholder="https://api.acme.com/hooks/openses" className="mono h-9 text-[12.5px]" autoFocus /></Field>
          <Field label="Description" hint="Optional, for your team."><Input value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} placeholder="Production app" className="h-9" /></Field>
          <Field label="Events" hint="Received = inbound mail to any inbox on any domain."><Chips options={ALL} value={f.events} onChange={(v) => setF({ ...f, events: v })} labelFor={(e) => EVENT_META[e].label} /></Field>
        </div>
        <DialogActions onCancel={() => onOpenChange(false)} onSubmit={() => save.mutate()} label={webhook ? "Save" : "Create"} busy={save.isPending} disabled={!valid} />
      </DialogContent>
    </Dialog>
  );
}
