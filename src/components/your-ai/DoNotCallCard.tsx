import { useState } from "react";
import { Link } from "react-router-dom";
import { Loader2, PhoneOff, Plus, X } from "lucide-react";

import { toast } from "@/components/ui/sonner";
import { useAddDoNotCall, useDoNotCallList, useRemoveDoNotCall, type DoNotCallEntry } from "@/lib/do-not-call-api";
import { formatDate } from "@/lib/format";
import { cn } from "@/lib/utils";

const errText = (err: unknown) => (err instanceof Error ? err.message : "Couldn't save that. Try again.");
const inputCls = "w-full rounded-md border border-border bg-background px-2.5 py-1.5 text-sm text-foreground placeholder:text-muted-foreground";
const smallBtn = "px-2.5 py-1.5 rounded-md text-xs font-medium flex items-center gap-1 disabled:opacity-50";

/**
 * The do-not-call list (docs/sales-calls.md → "The do-not-call list"): numbers the AI never calls.
 * A "don't call me" on an AI call adds itself; the owner can add one (a customer asked by text or
 * in person) and take one off, with the reason (they asked to be called again, or a mistake).
 */
export function DoNotCallCard({ orgId, companyId, companyName, canManage }: { orgId: string; companyId: string | null; companyName?: string | null; canManage: boolean }) {
  const list = useDoNotCallList(orgId, companyId);
  const add = useAddDoNotCall(orgId, companyId);
  const remove = useRemoveDoNotCall(orgId, companyId);
  const [adding, setAdding] = useState(false);
  const [phone, setPhone] = useState("");
  const [note, setNote] = useState("");
  const [removing, setRemoving] = useState<DoNotCallEntry | null>(null);
  const [reason, setReason] = useState("");
  const [showRemoved, setShowRemoved] = useState(false);

  const submitAdd = () =>
    add.mutate(
      { phone, note: note.trim() || null },
      {
        onSuccess: () => {
          toast.success("Added to the do-not-call list");
          setAdding(false);
          setPhone("");
          setNote("");
        },
        onError: (err) => toast.error(errText(err)),
      },
    );

  const submitRemove = () => {
    if (!removing) return;
    remove.mutate(
      { id: removing.id, reason },
      {
        onSuccess: () => {
          toast.success(`${removing.contactName ?? removing.phone} is off the list`);
          setRemoving(null);
          setReason("");
        },
        onError: (err) => toast.error(errText(err)),
      },
    );
  };

  const data = list.data;
  return (
    <section className="rounded-xl border border-border bg-card p-5 shadow-sm space-y-3">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2 className="text-sm font-semibold text-foreground flex items-center gap-2">
            <PhoneOff className="w-4 h-4 text-muted-foreground" /> Do-not-call list{companyName ? ` · ${companyName}` : ""}
          </h2>
          <p className="text-xs text-muted-foreground mt-0.5">
            Numbers your AI never calls{companyName ? ` for ${companyName}` : ""}. Each business has its own list. Anyone who says "don't call me" on an AI call is added automatically and kept for 3 years and 14 days, as Canada's telemarketing rules require.
          </p>
        </div>
        {canManage && !adding && (
          <button type="button" onClick={() => setAdding(true)} className={cn(smallBtn, "border border-border hover:bg-secondary shrink-0")}>
            <Plus className="w-3.5 h-3.5" /> Add a number
          </button>
        )}
      </div>

      {adding && (
        <div className="rounded-lg border border-border bg-secondary/40 p-3 space-y-2">
          <label className="block text-xs font-medium text-foreground">
            Phone number
            <input className={cn(inputCls, "mt-1")} inputMode="tel" placeholder="(705) 555-0123" value={phone} onChange={(e) => setPhone(e.target.value)} />
          </label>
          <label className="block text-xs font-medium text-foreground">
            Note (optional)
            <input className={cn(inputCls, "mt-1")} maxLength={200} placeholder="Asked by text not to be called" value={note} onChange={(e) => setNote(e.target.value)} />
          </label>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setAdding(false)} className={cn(smallBtn, "text-muted-foreground hover:text-foreground")}>
              Cancel
            </button>
            <button type="button" onClick={submitAdd} disabled={add.isPending || phone.replace(/\D/g, "").length < 10} className={cn(smallBtn, "bg-primary text-primary-foreground")}>
              {add.isPending && <Loader2 className="w-3 h-3 animate-spin" />} Add
            </button>
          </div>
        </div>
      )}

      {list.isLoading ? (
        <p className="text-xs text-muted-foreground flex items-center gap-1">
          <Loader2 className="w-3 h-3 animate-spin" /> Loading…
        </p>
      ) : list.isError ? (
        <p className="text-xs text-destructive">Couldn't load the list.</p>
      ) : !data || data.entries.length === 0 ? (
        <p className="text-sm text-muted-foreground">Nobody's on {companyName ? `${companyName}'s` : "the"} list.</p>
      ) : (
        <ul className="divide-y divide-border">
          {data.entries.map((e) => (
            <li key={e.id} className="py-2.5 flex items-start justify-between gap-3">
              <div className="min-w-0">
                <p className="text-sm font-medium text-foreground">
                  {e.contactName && e.contactId ? (
                    <Link to={`/crm/${e.contactId}`} className="hover:underline">
                      {e.contactName}
                    </Link>
                  ) : (
                    (e.contactName ?? e.phone)
                  )}
                  {e.contactName && <span className="font-normal text-muted-foreground"> · {e.phone}</span>}
                </p>
                <p className="text-xs text-muted-foreground">
                  {e.how} · {formatDate(e.addedAt, "MMM d, yyyy")}
                  {e.note ? ` · ${e.note}` : ""}
                </p>
              </div>
              {canManage && (
                <button type="button" onClick={() => setRemoving(e)} className={cn(smallBtn, "text-muted-foreground hover:text-foreground shrink-0")} aria-label={`Take ${e.contactName ?? e.phone} off the list`}>
                  <X className="w-3.5 h-3.5" /> Take off
                </button>
              )}
            </li>
          ))}
        </ul>
      )}

      {removing && (
        <div className="rounded-lg border border-border bg-secondary/40 p-3 space-y-2">
          <p className="text-xs text-foreground">
            Take <strong>{removing.contactName ?? removing.phone}</strong> off the list? Only do this if they asked to be called again, or it was added by mistake. Your AI still won't call them automatically until they agree to calls again.
          </p>
          <label className="block text-xs font-medium text-foreground">
            Why
            <input className={cn(inputCls, "mt-1")} maxLength={300} placeholder="They asked us to call again" value={reason} onChange={(e) => setReason(e.target.value)} />
          </label>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setRemoving(null)} className={cn(smallBtn, "text-muted-foreground hover:text-foreground")}>
              Cancel
            </button>
            <button type="button" onClick={submitRemove} disabled={remove.isPending || reason.trim().length < 3} className={cn(smallBtn, "bg-primary text-primary-foreground")}>
              {remove.isPending && <Loader2 className="w-3 h-3 animate-spin" />} Take off the list
            </button>
          </div>
        </div>
      )}

      {data && data.removed.length > 0 && (
        <div>
          <button type="button" onClick={() => setShowRemoved((v) => !v)} className="text-xs text-muted-foreground hover:text-foreground">
            {showRemoved ? "Hide" : "Show"} recently taken off ({data.removed.length})
          </button>
          {showRemoved && (
            <ul className="mt-2 space-y-1">
              {data.removed.map((r) => (
                <li key={r.id} className="text-xs text-muted-foreground">
                  {r.contactName ?? r.phone} · taken off {formatDate(r.removedAt, "MMM d, yyyy")}
                  {r.removedBy ? ` by ${r.removedBy}` : ""}
                  {r.reason ? `: ${r.reason}` : ""}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </section>
  );
}
