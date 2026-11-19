import { createFileRoute, Link } from "@tanstack/react-router";
import { ArrowLeft } from "lucide-react";
import { useDomain } from "@/lib/domain";
import { Page, PageHeader } from "@/components/page";
import { FeatureNotice } from "@/lib/extensions";
import { BroadcastEditor } from "@/components/broadcast-editor";
import { Button } from "@/components/ui/button";

export const Route = createFileRoute("/_app/broadcasts/new")({
  validateSearch: (s: Record<string, unknown>): { segment?: string } => ({ segment: typeof s.segment === "string" && s.segment ? s.segment : undefined }),
  component: NewBroadcast,
});

function NewBroadcast() {
  const { segment } = Route.useSearch();
  const { id: domainId, domain } = useDomain();
  return (
    <Page wide>
      <Button asChild variant="ghost" size="sm" className="-ml-2 mb-4 h-8 text-muted-foreground"><Link to="/broadcasts" search={{}}><ArrowLeft size={14} /> Broadcasts</Link></Button>
      <FeatureNotice feature="Broadcasts" />
      <PageHeader title="New broadcast" description={<>One-off send to a segment of <span className="mono text-foreground">{domain?.name}</span> contacts, through SES bulk sending.</>} />
      {domainId && <BroadcastEditor key={domainId} domainId={domainId} segmentId={segment} />}
    </Page>
  );
}
