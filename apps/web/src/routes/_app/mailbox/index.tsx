import { createFileRoute } from "@tanstack/react-router";
import { Mascot } from "@/components/mascot";

export const Route = createFileRoute("/_app/mailbox/")({
  component: () => (
    <div className="flex h-full flex-col items-center justify-center text-center text-muted-foreground">
      <Mascot state="reading" size={72} className="mb-3" />
      <div className="text-[14px] font-medium text-foreground">Pick a conversation</div>
      <div className="mt-1 text-[12.5px]">Replies go out through your SES, from the inbox address.</div>
    </div>
  ),
});
