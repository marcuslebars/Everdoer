import { useState } from "react";
import { Loader2, Phone } from "lucide-react";

import { toast } from "@/components/ui/sonner";
import { errorMessage } from "@/components/invoices/invoice-ui";
import { requestQuoteAiCall } from "@/lib/api-client";
import { useAiCallView } from "@/lib/api-hooks";
import { useAssistantName } from "@/lib/assistant-name";
import { useBrand } from "@/lib/brand-context";
import { assistantCopy } from "@/lib/platform-brand";
import { cn } from "@/lib/utils";

/**
 * "Have Everly call about this quote" (docs/sales-calls.md → "Quote follow-ups"): the AI calls the
 * customer about this quote — answers questions, offers to book, texts the deposit link — and texts
 * the owner how it went. Needs the customer's consent to automated calls, or the owner ticking that
 * they asked to be called.
 */
export function QuoteCallButton({ orgId, quoteId, contactId, firstName, className }: { orgId: string; quoteId: string; contactId: string; firstName: string; className?: string }) {
  const brand = useBrand();
  const assistantName = useAssistantName();
  const ai = (text: string) => assistantCopy(text, brand, assistantName);
  const [open, setOpen] = useState(false);
  const [customerAsked, setCustomerAsked] = useState(false);
  const [busy, setBusy] = useState(false);
  const view = useAiCallView(orgId, open ? contactId : null);
  const v = view.data;

  const blocked = v ? (v.availability !== "enabled" ? v.unavailableReason : !v.hasPhone ? `There's no phone number for ${firstName}.` : v.doNotCall ? `${firstName} is on your do-not-call list.` : null) : null;
  const needsWord = Boolean(v && !blocked && !v.hasConsent);

  const call = async () => {
    setBusy(true);
    try {
      const result = await requestQuoteAiCall(orgId, quoteId, { customerAsked });
      toast.success(result.message);
      setOpen(false);
      setCustomerAsked(false);
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  if (!open) {
    return (
      <button type="button" onClick={() => setOpen(true)} className={className}>
        <Phone className="w-3.5 h-3.5" /> {ai("Have Everly call about it")}
      </button>
    );
  }

  return (
    <div className="rounded-lg border border-border bg-secondary/40 p-3 space-y-2 text-xs">
      <p className="text-foreground">
        {ai("Everly")} calls {firstName} about this quote: answers questions, offers to book and texts the deposit link. You'll get a text with how it went.
      </p>
      {view.isLoading && (
        <p className="text-muted-foreground flex items-center gap-1">
          <Loader2 className="w-3 h-3 animate-spin" /> Checking…
        </p>
      )}
      {blocked && <p className="text-destructive">{blocked}</p>}
      {needsWord && (
        <label className="flex items-start gap-2 text-foreground">
          <input type="checkbox" className="mt-0.5" checked={customerAsked} onChange={(e) => setCustomerAsked(e.target.checked)} />
          <span>{firstName} asked us to call them. (They haven't agreed to automated calls, so tick this only if they did.)</span>
        </label>
      )}
      <div className="flex gap-2 justify-end">
        <button type="button" onClick={() => setOpen(false)} className="px-2.5 py-1.5 rounded-md text-muted-foreground hover:text-foreground">
          Cancel
        </button>
        <button
          type="button"
          onClick={() => void call()}
          disabled={busy || !v || Boolean(blocked) || (needsWord && !customerAsked)}
          className={cn("px-2.5 py-1.5 rounded-md bg-primary text-primary-foreground font-medium flex items-center gap-1 disabled:opacity-50")}
        >
          {busy ? <Loader2 className="w-3 h-3 animate-spin" /> : <Phone className="w-3 h-3" />} Call {firstName}
        </button>
      </div>
    </div>
  );
}
