/**
 * Price calculator maths (docs/site-builder.md → "Price calculator"). PURE: shared by the page
 * renderer (the price shown before any script runs), the builder, and the tests. CALC_SCRIPT in
 * site-render-blocks.ts does the same sums in the visitor's browser; keep the two in step.
 *
 *   price = (starting price + Σ number × per-unit + Σ added choices + Σ ticked extras)
 *           × Π multiplying choices, never below the minimum, rounded to the dollar.
 *   With a range, low/high are the price ∓ range %, rounded to the nearest $5.
 */
import type { CalcItem, CustomSiteBlock } from "./site-blocks";

export type CalculatorBlock = Extract<CustomSiteBlock, { type: "calculator" }>;

/** A visitor's answers: a number for a number question, the option index for a choice, ticked for an extra. */
export type CalcAnswers = Record<string, number | boolean>;

export interface CalcResult {
  total: number;
  low: number;
  high: number;
}

/** The answers a calculator starts with: each number's starting value, each choice's first option, no extras. */
export function defaultCalcAnswers(items: CalcItem[]): CalcAnswers {
  const out: CalcAnswers = {};
  for (const it of items)
    out[it.id] =
      it.kind === "number" ? it.value : it.kind === "choice" ? 0 : false;
  return out;
}

const round5 = (n: number) => Math.round(n / 5) * 5;

export function calcEstimate(
  block: Pick<CalculatorBlock, "base" | "minimum" | "items" | "range">,
  answers: CalcAnswers = defaultCalcAnswers(block.items),
): CalcResult {
  let sum = block.base;
  let factor = 1;
  for (const it of block.items) {
    const a = answers[it.id];
    if (it.kind === "number") {
      const raw = typeof a === "number" && Number.isFinite(a) ? a : it.value;
      sum += Math.min(it.max, Math.max(it.min, raw)) * it.price;
    } else if (it.kind === "choice") {
      const opt =
        it.options[
          typeof a === "number" && a >= 0 && a < it.options.length
            ? Math.floor(a)
            : 0
        ];
      if (!opt) continue;
      if (it.times) factor *= opt.price;
      else sum += opt.price;
    } else if (a === true) {
      sum += it.price;
    }
  }
  const total = Math.max(block.minimum, Math.round(sum * factor));
  if (!block.range) return { total, low: total, high: total };
  const r = block.range / 100;
  return {
    total,
    low: Math.max(0, round5(total * (1 - r))),
    high: round5(total * (1 + r)),
  };
}

/** "$1,250" (whole dollars). */
export function formatMoney(n: number): string {
  return `$${Math.round(n).toLocaleString("en-CA")}`;
}

/** "$540 – $660", or "$600" when there's no range. */
export function formatEstimate(r: CalcResult): string {
  return r.low === r.high
    ? formatMoney(r.total)
    : `${formatMoney(r.low)} – ${formatMoney(r.high)}`;
}

/** How an option or extra reads next to its label: "+$45", "×1.5", "−$20", or "" for nothing. */
export function priceTag(price: number, times = false): string {
  if (times) return price === 1 ? "" : `×${Number(price.toFixed(2))}`;
  if (!price) return "";
  return price < 0 ? `−${formatMoney(-price)}` : `+${formatMoney(price)}`;
}
