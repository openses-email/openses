import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Loader2, UserPlus } from "lucide-react";
import { toast } from "sonner";
import { api } from "@/lib/api";
import { errorMessage } from "@/lib/http";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";

/**
 * Asks an invited person whether to join the account they were invited to. Joining is always
 * their choice: signing in alone never moves anyone into another account.
 */
export function InvitationPrompt() {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["myInvitation"], queryFn: api.myInvitation, staleTime: 60_000 });
  const fail = (err: unknown) => toast.error(errorMessage(err));
  // Every cached query belongs to the account being left, so start again from a clean page.
  const accept = useMutation({ mutationFn: api.acceptInvitation, onSuccess: () => { window.location.assign("/"); }, onError: fail });
  const decline = useMutation({ mutationFn: api.declineInvitation, onSuccess: () => { qc.setQueryData(["myInvitation"], null); toast("Invitation declined."); }, onError: fail });
  const inv = q.data;
  const busy = accept.isPending || decline.isPending;
  if (!inv) return null;
  return (
    <Dialog open onOpenChange={() => {}}>
      <DialogContent className="sm:max-w-[540px]" onInteractOutside={(e) => e.preventDefault()} onEscapeKeyDown={(e) => e.preventDefault()}>
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2"><UserPlus size={16} className="text-brand" /> Join {inv.account}?</DialogTitle>
          <DialogDescription>
            {inv.invitedBy ? <>{inv.invitedBy} invited you</> : <>You were invited</>} to join <span className="font-medium text-foreground">{inv.account}</span> as {inv.role === "admin" ? "an admin" : inv.role === "mailbox" ? "a mailbox user (your own inbox only)" : "a member"}.
            If you join, you work in that account and your own empty account is removed. Only accept if you know who invited you.
          </DialogDescription>
        </DialogHeader>
        <div className="flex justify-end gap-2">
          <Button variant="outline" disabled={busy} onClick={() => decline.mutate()}>{decline.isPending && <Loader2 size={13} className="animate-spin" />} Decline</Button>
          <Button disabled={busy} onClick={() => accept.mutate()}>{accept.isPending && <Loader2 size={13} className="animate-spin" />} Join {inv.account}</Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
