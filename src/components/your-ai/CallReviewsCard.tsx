import { useState } from "react";
import { Check, ChevronDown, ChevronUp, Loader2, ShieldCheck } from "lucide-react";

import { toast } from "@/components/ui/sonner";
import { useCallReviews, useCallTranscript, useDismissCallReview, type FlaggedCall } from "@/lib/call-reviews-api";
import { formatDate } from "@/lib/format";
import { cn } from "@/lib/utils";

const ISSUE_LABEL: Record<string, string> = {
  made_up: "Made something up",
  wrong_info: "Wrong information",
  missed_request: "Missed what they asked",
  no_follow_through: "Didn't follow through",
  stuck_or_looping: "Got stuck",
  rude_or_robotic: "Came across badly",
  privacy: "Shared private details",
  other: "Other",
};

function Transcript({ orgId, companyId, reviewId }: { orgId: string; companyId: string | null; reviewId: string }) {
  const { data, isLoading } = useCallTranscript(orgId, companyId, reviewId);
  if (isLoading) return <p className="text-xs text-muted-foreground flex items-center gap-1"><Loader2 className="w-3 h-3 animate-spin" /> Loading the call…</p>;
  return <pre className="mt-2 max-h-72 overflow-auto whitespace-pre-wrap rounded-md bg-secondary/60 p-2 text-[11px] leading-relaxed text-foreground">{(data?.lines ?? ["(No transcript)"]).join("\n")}</pre>;
}

function CallRow({ call, orgId, companyId, canManage }: { call: FlaggedCall; orgId: string; companyId: string | null; canManage: boolean }) {
  const [open, setOpen] = useState(false);
  const dismiss = useDismissCallReview(orgId, companyId);
  return (
    <li className="py-3 space-y-1.5">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-sm font-medium text-foreground">
            {call.caller} <span className="font-normal text-muted-foreground">· {formatDate(call.when, "MMM d, h:mm a")}</span>
          </p>
          {call.summary && <p className="text-xs text-muted-foreground">{call.summary}</p>}
        </div>
        <span className={cn("shrink-0 rounded-full px-2 py-0.5 text-[11px] font-semibold", call.verdict === "bad" ? "bg-destructive/10 text-destructive" : "bg-amber-500/10 text-amber-700 dark:text-amber-400")}>{call.score}/5</span>
      </div>
      <ul className="space-y-1">
        {call.issues.map((issue, i) => (
          <li key={i} className="text-xs text-foreground">
            <span className="font-medium">{ISSUE_LABEL[issue.kind] ?? "Issue"}:</span> {issue.what}
            {issue.quote && <span className="text-muted-foreground"> ("{issue.quote}")</span>}
          </li>
        ))}
      </ul>
      {call.fix && (
        <p className="text-xs text-foreground rounded-md bg-primary/5 border border-primary/20 px-2 py-1.5">
          <span className="font-medium">Fix:</span> {call.fix}
        </p>
      )}
      <div className="flex gap-2">
        <button type="button" onClick={() => setOpen((v) => !v)} className="text-xs text-muted-foreground hover:text-foreground flex items-center gap-1">
          {open ? <ChevronUp className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />} {open ? "Hide the call" : "Read the call"}
        </button>
        {canManage && (
          <button
            type="button"
            disabled={dismiss.isPending}
            onClick={() => dismiss.mutate(call.id, { onSuccess: () => toast.success("Marked reviewed"), onError: (err) => toast.error(err instanceof Error ? err.message : "Couldn't save that.") })}
            className="text-xs text-muted-foreground hover:text-foreground flex items-center gap-1 disabled:opacity-50"
          >
            <Check className="w-3 h-3" /> Mark reviewed
          </button>
        )}
      </div>
      {open && <Transcript orgId={orgId} companyId={companyId} reviewId={call.id} />}
    </li>
  );
}

/**
 * "Calls to review" (docs/call-reviews.md): every finished AI call is graded by Claude; this
 * shows the week's score and the calls that need a look, each with what went wrong and one fix.
 */
export function CallReviewsCard({ orgId, companyId, canManage }: { orgId: string; companyId: string | null; canManage: boolean }) {
  const { data, isLoading, isError } = useCallReviews(orgId, companyId);
  return (
    <section className="rounded-xl border border-border bg-card p-5 shadow-sm space-y-3">
      <div>
        <h2 className="text-sm font-semibold text-foreground flex items-center gap-2">
          <ShieldCheck className="w-4 h-4 text-primary" /> Calls to review
        </h2>
        <p className="text-xs text-muted-foreground mt-0.5">
          {data && data.week.reviewed > 0
            ? `This week: ${data.week.reviewed} call${data.week.reviewed === 1 ? "" : "s"} checked, average ${data.week.average}/5.`
            : "Every finished AI call is checked: did it make anything up, help the caller and follow through."}{" "}
          You'll get one text on Monday if any need a look.
        </p>
      </div>
      {isLoading ? (
        <p className="text-xs text-muted-foreground flex items-center gap-1"><Loader2 className="w-3 h-3 animate-spin" /> Loading…</p>
      ) : isError || !data ? (
        <p className="text-xs text-destructive">Couldn't load the reviews.</p>
      ) : data.flagged.length === 0 ? (
        <p className="text-sm text-muted-foreground">Nothing to look at. {data.week.reviewed > 0 ? "Every call went fine." : ""}</p>
      ) : (
        <ul className="divide-y divide-border">
          {data.flagged.map((call) => (
            <CallRow key={call.id} call={call} orgId={orgId} companyId={companyId} canManage={canManage} />
          ))}
        </ul>
      )}
    </section>
  );
}
