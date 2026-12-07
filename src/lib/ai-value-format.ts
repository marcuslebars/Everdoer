/** Wording for "What your AI did" (docs/ai-value.md). */
import type { AiValue } from "@/lib/ai-value-api";

export function money(cents: number): string {
  return `$${Math.round(cents / 100).toLocaleString("en-CA")}`;
}

export function phoneTime(minutes: number): string {
  if (minutes < 60) return `${minutes} min`;
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return m ? `${h} h ${m} min` : `${h} h`;
}

export const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString("en-CA")} ${n === 1 ? one : many}`;

/** One plain sentence: what the AI did in the period. PURE. */
export function aiValueSentence(v: AiValue, assistant = "Your AI"): string {
  const parts: string[] = [];
  if (v.calls.answered) parts.push(`answered ${plural(v.calls.answered, "call")}${v.calls.afterHours ? ` (${v.calls.afterHours} after hours)` : ""}`);
  if (v.quotes.sent) parts.push(`sent ${plural(v.quotes.sent, "quote")}`);
  if (v.jobsBooked.count) parts.push(`booked ${plural(v.jobsBooked.count, "job")}`);
  if (v.texts.sent && parts.length < 3) parts.push(`texted ${plural(v.texts.conversations || v.texts.sent, "customer")}`);
  if (parts.length === 0) return `Nothing yet in the last ${v.days} days.`;
  const list = parts.length === 1 ? parts[0] : `${parts.slice(0, -1).join(", ")} and ${parts[parts.length - 1]}`;
  return `In the last ${v.days} days ${assistant.toLowerCase() === "your ai" ? "your AI" : assistant} ${list}${v.workWonCents ? `, winning ${money(v.workWonCents)} of work` : ""}.`;
}

