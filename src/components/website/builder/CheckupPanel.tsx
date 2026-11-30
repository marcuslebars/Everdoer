import { AlertCircle, ArrowRight, CheckCircle2, Lightbulb, X } from "lucide-react";

import type { CheckupIssue } from "@/lib/site-checkup";
import { cn } from "@/lib/utils";

/**
 * Site checkup (docs/site-builder.md → "Site checkup"): what to fix first, then tips, each with a
 * button to the place to fix it. It updates as the draft changes.
 */
export function CheckupPanel({ issues, onGo, onClose }: { issues: CheckupIssue[]; onGo: (issue: CheckupIssue) => void; onClose: () => void }) {
  const fixes = issues.filter((i) => i.level === "fix");
  const tips = issues.filter((i) => i.level === "tip");
  const list = (items: CheckupIssue[], level: "fix" | "tip") => (
    <ul className="space-y-1.5">
      {items.map((issue) => (
        <li key={issue.id} className={cn("rounded-md border p-2.5", level === "fix" ? "border-red-200 bg-red-50/60 dark:border-red-900 dark:bg-red-950/30" : "border-border")}>
          <p className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">{issue.place}</p>
          <p className="mt-0.5 text-sm text-foreground">{issue.message}</p>
          <button type="button" className="mt-1.5 inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline" onClick={() => onGo(issue)}>
            Go there <ArrowRight className="h-3 w-3" />
          </button>
        </li>
      ))}
    </ul>
  );
  return (
    <div className="flex h-full flex-col">
      <div className="flex items-start justify-between gap-2 border-b border-border px-4 py-3">
        <div className="min-w-0">
          <p className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">Site</p>
          <h3 className="truncate text-sm font-semibold text-foreground">Checkup</h3>
        </div>
        <button type="button" className="rounded p-1 text-muted-foreground hover:bg-secondary" onClick={onClose} aria-label="Close">
          <X className="h-4 w-4" />
        </button>
      </div>
      <div className="flex-1 space-y-5 overflow-y-auto px-4 py-4">
        {!issues.length ? (
          <div className="flex flex-col items-center gap-2 py-8 text-center">
            <CheckCircle2 className="h-8 w-8 text-emerald-600" />
            <p className="text-sm font-medium text-foreground">Nothing to fix</p>
            <p className="text-xs text-muted-foreground">Every block has something to show, every link goes somewhere, and every photo has a description.</p>
          </div>
        ) : null}
        {fixes.length ? (
          <section className="space-y-2" aria-label="To fix">
            <h4 className="flex items-center gap-1.5 text-sm font-semibold text-foreground">
              <AlertCircle className="h-4 w-4 text-red-600" /> To fix ({fixes.length})
            </h4>
            {list(fixes, "fix")}
          </section>
        ) : null}
        {tips.length ? (
          <section className="space-y-2" aria-label="Tips">
            <h4 className="flex items-center gap-1.5 text-sm font-semibold text-foreground">
              <Lightbulb className="h-4 w-4 text-amber-500" /> Tips ({tips.length})
            </h4>
            {list(tips, "tip")}
          </section>
        ) : null}
      </div>
    </div>
  );
}
