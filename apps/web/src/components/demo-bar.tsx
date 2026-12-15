import { useEffect, useState } from "react";
import { Link, useNavigate } from "@tanstack/react-router";
import { ArrowRight, Sparkles } from "lucide-react";
import { isDemo } from "@/lib/demo";
import { ext } from "@/lib/extensions";
import { Mascot } from "@/components/mascot";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";

/** The strip above every page in demo mode: what this is, and the way out. */
export function DemoBar() {
  if (!isDemo()) return null;
  return (
    <div className="flex items-center gap-3 border-b border-brand/20 bg-brand-soft px-4 py-2 text-[13px]">
      <Sparkles size={14} className="shrink-0 text-brand" />
      <span className="min-w-0 flex-1 truncate"><span className="font-semibold">You're exploring a demo.</span> <span className="text-muted-foreground">Sample data for Acme. Connect Amazon SES to make it yours{ext.goLiveNotes?.bar ?? ""}.</span></span>
      <Link to="/go-live" className="inline-flex shrink-0 items-center gap-1 rounded-md bg-foreground px-3 py-1.5 text-[12.5px] font-medium text-white hover:bg-foreground/90">Go live <ArrowRight size={13} /></Link>
    </div>
  );
}

/** Opens when a demo action would change or send something. */
export function DemoDialog() {
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const on = () => setOpen(true);
    window.addEventListener("openses:demo", on);
    return () => window.removeEventListener("openses:demo", on);
  }, []);
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent className="sm:max-w-[440px]">
        <div className="flex justify-center pt-2"><Mascot size={64} state="happy" /></div>
        <DialogHeader className="text-center sm:text-center">
          <DialogTitle>This part is the demo</DialogTitle>
          <DialogDescription>Everything here is sample data, so nothing is sent or saved. Connect your Amazon SES and add your domain to do it for real. It takes about 10 minutes, and we walk you through it.</DialogDescription>
        </DialogHeader>
        <div className="mt-2 flex flex-col gap-2">
          <Button onClick={() => { setOpen(false); navigate({ to: "/go-live" }); }}>Go live <ArrowRight size={14} /></Button>
          <Button variant="ghost" onClick={() => setOpen(false)}>Keep exploring</Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
