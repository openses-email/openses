import { createFileRoute } from "@tanstack/react-router";
import { Inbox as InboxIcon } from "lucide-react";

export const Route = createFileRoute("/_app/inbox/")({
  component: () => (
    <div className="flex h-full flex-col items-center justify-center text-center text-muted-foreground">
      <span className="mb-3 inline-flex h-10 w-10 items-center justify-center rounded-xl bg-muted"><InboxIcon size={18} /></span>
      <div className="text-[14px] font-medium text-foreground">Select a thread</div>
      <div className="mt-1 text-[12.5px]">Replies go out through your SES from the inbox address.</div>
    </div>
  ),
});
