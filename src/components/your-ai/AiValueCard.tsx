import { useState } from "react";
import { Loader2, Sparkles } from "lucide-react";

import { aiValueSentence, money, phoneTime, plural } from "@/lib/ai-value-format";
import { useAiValue, type AiValuePeriod } from "@/lib/ai-value-api";
import { cn } from "@/lib/utils";

const PERIODS: AiValuePeriod[] = [7, 30, 90];

function Tile({ label, value, hint, className }: { label: string; value: string; hint?: string | null; className?: string }) {
  return (
    <div className={cn("rounded-lg border border-border bg-background px-3 py-2.5", className)}>
      <p className="text-[11px] uppercase tracking-wider text-muted-foreground">{label}</p>
      <p className="text-lg font-semibold text-foreground leading-tight mt-0.5">{value}</p>
      {hint && <p className="text-xs text-muted-foreground mt-0.5">{hint}</p>}
    </div>
  );
}

/**
 * "What your AI did" (docs/ai-value.md): calls answered, quotes, jobs booked, texts, follow-up
 * calls and the work it won, over the last 7, 30 or 90 days.
 */
export function AiValueCard({ orgId, companyId, assistantName }: { orgId: string; companyId: string | null; assistantName?: string | null }) {
  const [days, setDays] = useState<AiValuePeriod>(30);
  const { data: v, isLoading, isError } = useAiValue(orgId, companyId, days);
  const who = assistantName?.trim() || "Your AI";

  return (
    <section className="rounded-xl border border-border bg-card p-5 shadow-sm space-y-4">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2 className="text-sm font-semibold text-foreground flex items-center gap-2">
            <Sparkles className="w-4 h-4 text-primary" /> What {who === "Your AI" ? "your AI" : who} did for you
          </h2>
          {v && <p className="text-xs text-muted-foreground mt-0.5">{aiValueSentence(v, who)}</p>}
        </div>
        <div className="flex rounded-md border border-border p-0.5 shrink-0" role="group" aria-label="Period">
          {PERIODS.map((d) => (
            <button
              key={d}
              type="button"
              onClick={() => setDays(d)}
              aria-pressed={days === d}
              className={cn("px-2 py-1 text-xs rounded", days === d ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:text-foreground")}
            >
              {d} days
            </button>
          ))}
        </div>
      </div>

      {isLoading ? (
        <p className="text-xs text-muted-foreground flex items-center gap-1">
          <Loader2 className="w-3 h-3 animate-spin" /> Adding it up…
        </p>
      ) : isError || !v ? (
        <p className="text-xs text-destructive">Couldn't load this right now.</p>
      ) : (
        <>
          <div className="grid grid-cols-2 gap-2">
            <Tile label="Work won" value={money(v.workWonCents)} hint="Approved quotes and jobs it booked" className="bg-primary/5 border-primary/30" />
            <Tile label="Deposits collected" value={money(v.quotes.depositCents)} hint={v.quotes.deposits ? plural(v.quotes.deposits, "deposit") : "From its quotes"} className="bg-primary/5 border-primary/30" />
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
            <Tile label="Calls answered" value={v.calls.answered.toLocaleString("en-CA")} hint={v.calls.answered ? `${v.calls.afterHours} after hours` : null} />
            <Tile label="Phone time handled" value={phoneTime(v.phoneMinutes)} />
            <Tile label="Quotes sent" value={v.quotes.sent.toLocaleString("en-CA")} hint={v.quotes.sent ? `${money(v.quotes.sentCents)} quoted · ${v.quotes.approved} approved` : null} />
            <Tile label="Jobs booked" value={v.jobsBooked.count.toLocaleString("en-CA")} hint={v.jobsBooked.cents ? money(v.jobsBooked.cents) : null} />
            <Tile label="Texts sent" value={v.texts.sent.toLocaleString("en-CA")} hint={v.texts.conversations ? `to ${plural(v.texts.conversations, "customer")}` : null} />
            <Tile label="Emergencies flagged" value={v.calls.emergencies.toLocaleString("en-CA")} hint={v.calls.emergencies ? "You were alerted right away" : null} />
            {v.outbound.placed > 0 && <Tile label="Calls it made" value={v.outbound.placed.toLocaleString("en-CA")} hint={`${v.outbound.reached} reached · ${v.outbound.booked} booked`} />}
            {v.ownerQuestions.asked > 0 && <Tile label="Questions sent to you" value={v.ownerQuestions.asked.toLocaleString("en-CA")} hint={`${v.ownerQuestions.answered} answered`} />}
          </div>
          <p className="text-[11px] text-muted-foreground">Counts what the AI did itself; your own test calls aren't included. Amounts are before tax.</p>
        </>
      )}
    </section>
  );
}
