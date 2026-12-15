import { createFileRoute, Link, useNavigate, useSearch } from "@tanstack/react-router";
import { API_ORIGIN } from "@/lib/http";
import { useQuery } from "@tanstack/react-query";
import { ArrowLeft, KeyRound, LockKeyhole, Mail, Plus, Receipt, Sparkles, type LucideIcon } from "lucide-react";
import { api, type EmailType } from "@/lib/api";
import { useDomain } from "@/lib/domain";
import { num, relative } from "@/lib/format";
import { Page, PageHeader, Empty, Code, CardList, CardRow } from "@/components/page";
import { Skeleton } from "@/components/ui/skeleton";
import { Button } from "@/components/ui/button";
import { CopyValue } from "@/components/copy-value";
import { EmailsPage, emailSearch, type EmailSearch } from "./emails/index";

/**
 * Transactional: the emails your app sends one person at a time (verification code, receipt, reset),
 * one card per kind. Opening a kind lists every email of that kind.
 */
export const Route = createFileRoute("/_app/transactional")({
  validateSearch: emailSearch,
  component: TransactionalPage,
});

function TransactionalPage() {
  const search = useSearch({ strict: false }) as EmailSearch;
  return search.type ? <TypeEmails type={search.type} /> : <Types />;
}

const ICONS: [RegExp, LucideIcon][] = [
  [/code|sign.?in|log.?in|verif|otp|magic/i, KeyRound],
  [/reset|password/i, LockKeyhole],
  [/receipt|invoice|payment|order|billing/i, Receipt],
  [/welcome|onboard/i, Sparkles],
];
const iconFor = (t: EmailType) => ICONS.find(([re]) => re.test(`${t.name} ${t.subject}`))?.[1] ?? Mail;
const pct = (part: number, whole: number) => (whole ? `${Math.round((part / whole) * 100)}%` : "—");

function Types() {
  const { id: domainId, domain } = useDomain();
  const q = useQuery({ queryKey: ["emailTypes", domainId], queryFn: () => api.emailTypes(domainId), enabled: !!domainId });
  const rows = q.data ?? [];
  const navigate = useNavigate();

  return (
    <Page wide>
      <PageHeader
        title="Transactional"
        description={<>Emails your app sends one person at a time from <span className="mono text-foreground">{domain?.name}</span>, grouped by kind. Send one through the API with its template's name or ID.</>}
        actions={<Button asChild><Link to="/templates"><Plus size={14} /> New transactional email</Link></Button>}
      />

      {q.isLoading ? (
        <div className="space-y-2">{Array.from({ length: 4 }).map((_, i) => <Skeleton key={i} className="h-[68px] rounded-xl" />)}</div>
      ) : rows.length === 0 ? (
        <div className="rounded-2xl border bg-card">
          <Empty mood="idle" title="No transactional emails yet" description="Make a template (Welcome, Verification code, Receipt…), then send it from your app with its ID. Each kind shows up here with its numbers." />
          <div className="mx-auto max-w-[620px] px-6 pb-8">
            <Code>{`curl -X POST ${API_ORIGIN}/v1/emails \\
  -H "Authorization: Bearer os_live_…" \\
  -H "Content-Type: application/json" \\
  -d '{"from":"hello@${domain?.name ?? "acme.com"}","to":"jane@example.com","template":"Verification code","variables":{"code":"482913"}}'`}</Code>
          </div>
        </div>
      ) : (
        <CardList>
          {rows.map((t) => {
            const Icon = iconFor(t);
            return (
              <CardRow
                key={t.key}
                grow
                onClick={() => navigate({ to: "/transactional", search: { type: t.key } })}
                leading={<span className="inline-flex h-9 w-9 items-center justify-center rounded-lg bg-brand-soft text-brand"><Icon size={16} /></span>}
                title={<span className="truncate text-[14px] font-semibold">{t.name}</span>}
                subtitle={<span className="flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-0.5">
                  <span className="truncate">{t.subject}</span>
                  <span className="text-muted-foreground/50">·</span>
                  {t.templateId
                    ? <span className="inline-flex shrink-0 items-center gap-1" onClick={(e) => e.stopPropagation()}><CopyValue text={t.templateId} /></span>
                    : <span className="shrink-0">No template{t.tag ? ` · #${t.tag}` : ""}</span>}
                </span>}
                stats={[
                  { label: "Sent", value: num(t.sent) },
                  { label: "Delivered", value: pct(t.delivered, t.sent) },
                  { label: "Opened", value: pct(t.opened, t.sent) },
                  { label: "Bounced", value: pct(t.bounced, t.sent), tone: t.bounced / Math.max(t.sent, 1) > 0.03 ? "bad" : "muted" },
                  { label: "Last sent", value: relative(t.lastSentAt), tone: "muted" },
                ]}
              />
            );
          })}
        </CardList>
      )}
      <p className="mt-6 text-[12.5px] text-muted-foreground">Last 90 days. Grouped by the template an email was sent with, else its tag, else its subject. Every single email is in <Link to="/emails" className="underline">Activity</Link>.</p>
    </Page>
  );
}

/** Every email of one kind, with a way back to the kinds. */
function TypeEmails({ type }: { type: string }) {
  return (
    <div>
      <div className="mx-auto w-full max-w-[1400px] px-4 pt-5 sm:px-8 sm:pt-8">
        <Link to="/transactional" search={{}} className="inline-flex items-center gap-1.5 text-[13px] text-muted-foreground hover:text-foreground"><ArrowLeft size={14} /> All transactional emails</Link>
      </div>
      <EmailsPage transactional typeKey={type} />
    </div>
  );
}
