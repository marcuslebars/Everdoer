import { useState } from "react";
import { ArrowDown, ArrowUp, ClipboardCopy, Copy, Crosshair, EyeOff, Plus, Trash2, X } from "lucide-react";

import { Switch } from "@/components/ui/switch";
import { blockKind, blockProblem, blockTitle, mergeLayout } from "@/lib/site-builder";
import { calcEstimate, formatEstimate } from "@/lib/site-calc";
import {
  BLOCK_TONES,
  CALC_ITEM_LABELS,
  type CalcItem,
  type CalcItemKind,
  FORM_FIELD_LABELS,
  FORM_FIELD_TYPES,
  GALLERY_STYLE_LABELS,
  GALLERY_STYLES,
  type BlockAnimation,
  type FormField,
  type FormFieldType,
  parseVideoUrl,
  SITE_BLOCK_LIMITS,
  MARQUEE_SEPARATORS,
  SOCIAL_NETWORK_LABELS,
  SOCIAL_NETWORKS,
  type MarqueeSeparator,
  type BlockImage,
  type BlockLink,
  type BlockTone,
  type SiteBlock,
  type SocialNetwork,
} from "@/lib/site-blocks";
import { FEATURE_ICON_LABELS, FEATURE_ICONS, featureIconSvg } from "@/lib/site-feature-icons";
import type { AiFieldKind } from "@/lib/site-ai";
import { cn } from "@/lib/utils";

import { AiAssist } from "./AiAssist";

import { ArtEditor } from "./ArtEditor";
import { DividerEditor } from "./DividerEditor";
import { EffectsEditor } from "./EffectsEditor";
import { FocusPicker } from "./FocusPicker";
import { ImagePicker } from "./ImagePicker";
import { LayoutEditor } from "./LayoutEditor";

const inputCls =
  "w-full bg-background border border-border rounded-md px-2.5 py-1.5 text-sm text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-1 focus:ring-primary/50";
const labelCls = "block text-xs font-medium text-foreground mb-1";
const hintCls = "text-xs text-muted-foreground mt-1";
const smallBtn = "inline-flex items-center gap-1 rounded-md border border-border px-2 py-1 text-xs font-medium text-foreground hover:bg-secondary disabled:opacity-50";

const TONE_LABEL: Record<BlockTone, string> = { plain: "Plain", tinted: "Soft colour", brand: "Main colour" };
const SOCIAL_LABEL = SOCIAL_NETWORK_LABELS;

export interface InspectorProps {
  /** The site's default scroll-in animation (Style), and playing this block's animation in the preview. */
  siteAnimate?: BlockAnimation | null;
  onPlay?: () => void;
  block: SiteBlock;
  /** `typing` merges this change into the last undo step. */
  onChange: (patch: Record<string, unknown>, typing?: boolean) => void;
  onRemove: () => void;
  onDuplicate: () => void;
  /** Copy the block (to paste on another page or site). */
  onCopy?: () => void;
  onClose: () => void;
  /** Upload an image file and return its URL. */
  uploadImage: (file: File) => Promise<string>;
  /** The business's own photos, to pick from. */
  photos: string[];
  /** Where the built-in sections' words are edited. */
  settingsHref: string;
}

function Field({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) {
  return (
    <label className="block">
      <span className={labelCls}>{label}</span>
      {children}
      {hint ? <span className={hintCls}>{hint}</span> : null}
    </label>
  );
}

function Choice<T extends string>({ label, value, options, onChange }: { label: string; value: T; options: Array<[T, string]>; onChange: (v: T) => void }) {
  return (
    <div>
      <span className={labelCls}>{label}</span>
      <div className="flex flex-wrap gap-1">
        {options.map(([v, text]) => (
          <button key={v} type="button" className={cn(smallBtn, value === v && "bg-primary text-primary-foreground border-primary")} aria-pressed={value === v} onClick={() => onChange(v)}>
            {text}
          </button>
        ))}
      </div>
    </div>
  );
}

function Text({ value, onChange, max, placeholder, ai }: { value: string; onChange: (v: string) => void; max: number; placeholder?: string; ai?: AiFieldKind }) {
  const input = <input className={inputCls} value={value ?? ""} maxLength={max} placeholder={placeholder} onChange={(e) => onChange(e.target.value)} />;
  if (!ai) return input;
  return (
    <span className="flex items-center gap-1">
      {input}
      <AiAssist value={value ?? ""} kind={ai} onResult={(t) => onChange(t.slice(0, max))} />
    </span>
  );
}

function Area({ value, onChange, max, rows = 5, placeholder, mono, ai }: { value: string; onChange: (v: string) => void; max: number; rows?: number; placeholder?: string; mono?: boolean; ai?: AiFieldKind }) {
  if (ai) {
    return (
      <span className="relative block">
        <Area value={value} onChange={onChange} max={max} rows={rows} placeholder={placeholder} mono={mono} />
        <AiAssist value={value ?? ""} kind={ai} onResult={(t) => onChange(t.slice(0, max))} className="absolute right-1 top-1 bg-background/90" />
      </span>
    );
  }
  return (
    <textarea
      className={cn(inputCls, "resize-y", mono && "font-mono text-xs")}
      value={value ?? ""}
      rows={rows}
      maxLength={max}
      placeholder={placeholder}
      spellCheck={!mono}
      onChange={(e) => onChange(e.target.value)}
    />
  );
}

// ── Forms ────────────────────────────────────────────────────────────────────

const CHOICE_TYPES: FormFieldType[] = ["select", "radio", "checkboxes"];

function nextFieldId(fields: FormField[]): string {
  const used = new Set(fields.map((f) => f.id));
  let n = fields.length + 1;
  while (used.has(`f${n}`)) n++;
  return `f${n}`;
}

function FormEditor({
  block,
  onChange,
  type,
}: {
  block: Extract<SiteBlock, { type: "form" }>;
  onChange: InspectorProps["onChange"];
  type: (key: string) => (v: string) => void;
}) {
  const L = SITE_BLOCK_LIMITS;
  const fields = block.fields;
  const setFields = (next: FormField[], typing = false) => onChange({ fields: next }, typing);
  const setField = (i: number, patch: Partial<FormField>, typing = false) => setFields(fields.map((f, j) => (j === i ? { ...f, ...patch } : f)), typing);
  const changeType = (i: number, t: FormFieldType) => {
    const f = fields[i];
    const keepLabel = f.label && f.label !== FORM_FIELD_LABELS[f.type];
    const options = CHOICE_TYPES.includes(t) ? (f.options?.length ? f.options : ["Option 1", "Option 2"]) : undefined;
    setField(i, { type: t, label: keepLabel ? f.label : FORM_FIELD_LABELS[t], options });
  };
  return (
    <>
      <Field label="Heading">
        <Text value={block.heading} max={L.heading} onChange={type("heading")} ai="heading" />
      </Field>
      <Field label="Text above the form (optional)">
        <Area value={block.text} max={L.text} rows={2} onChange={type("text")} ai="line" />
      </Field>
      <div className="space-y-2">
        <span className={labelCls}>
          Questions ({fields.length}/{L.formFields})
        </span>
        {fields.map((f, i) => (
          <div key={f.id} className="space-y-1.5 rounded-md border border-border p-2">
            <div className="flex items-center gap-1.5">
              <select className={cn(inputCls, "w-auto")} value={f.type} aria-label="Kind of question" onChange={(e) => changeType(i, e.target.value as FormFieldType)}>
                {FORM_FIELD_TYPES.map((t) => (
                  <option key={t} value={t}>
                    {FORM_FIELD_LABELS[t]}
                  </option>
                ))}
              </select>
              <span className="ml-auto flex gap-1">
                <button type="button" className={smallBtn} disabled={i === 0} onClick={() => setFields(swap(fields, i, i - 1))} aria-label="Move up">
                  <ArrowUp className="h-3 w-3" />
                </button>
                <button type="button" className={smallBtn} disabled={i === fields.length - 1} onClick={() => setFields(swap(fields, i, i + 1))} aria-label="Move down">
                  <ArrowDown className="h-3 w-3" />
                </button>
                <button type="button" className={smallBtn} onClick={() => setFields(fields.filter((_, j) => j !== i))} aria-label="Remove question">
                  <X className="h-3 w-3" />
                </button>
              </span>
            </div>
            <input className={inputCls} value={f.label} maxLength={L.formLabel} placeholder="The question" aria-label="Question" onChange={(e) => setField(i, { label: e.target.value }, true)} />
            {CHOICE_TYPES.includes(f.type) ? (
              <Field label="Choices, one per line">
                <textarea
                  className={cn(inputCls, "resize-y")}
                  rows={Math.min(6, Math.max(2, (f.options ?? []).length))}
                  value={(f.options ?? []).join("\n")}
                  onChange={(e) =>
                    setField(
                      i,
                      {
                        options: e.target.value
                          .split("\n")
                          .map((o) => o.slice(0, L.formOption))
                          .slice(0, L.formOptions),
                      },
                      true,
                    )
                  }
                />
              </Field>
            ) : f.type !== "date" ? (
              <input className={inputCls} value={f.placeholder ?? ""} maxLength={L.formLabel} placeholder="Hint inside the box (optional)" aria-label="Hint inside the box" onChange={(e) => setField(i, { placeholder: e.target.value || undefined }, true)} />
            ) : null}
            <div className="flex items-center justify-between text-sm">
              <span>Must be answered</span>
              <Switch checked={f.required} onCheckedChange={(on) => setField(i, { required: on })} aria-label="Must be answered" />
            </div>
          </div>
        ))}
        {fields.length < L.formFields ? (
          <button type="button" className={smallBtn} onClick={() => setFields([...fields, { id: nextFieldId(fields), type: "text", label: "", required: false }])}>
            <Plus className="h-3.5 w-3.5" /> Add a question
          </button>
        ) : null}
      </div>
      <Field label="Button">
        <Text value={block.submitLabel} max={L.label} onChange={type("submitLabel")} />
      </Field>
      <Field label="Thank-you message" hint="Shows in place of the form once it's sent.">
        <Area value={block.successMessage} max={200} rows={2} onChange={type("successMessage")} />
      </Field>
      <Field label="Name in your leads (optional)" hint="What the lead is for in Everdoer, e.g. Spring clean-up sign-up. Blank uses the heading.">
        <Text value={block.leadLabel} max={120} onChange={type("leadLabel")} />
      </Field>
      <p className={hintCls}>
        Answers arrive in Everdoer as a lead, with the same spam and bot checks as your quote form. The first Name, Email and Phone questions fill in the lead&apos;s contact details; every other answer goes in its notes.
      </p>
    </>
  );
}

// ── Price calculator ─────────────────────────────────────────────────────────

const CALC_RANGES: Array<[number, string]> = [
  [0, "One price"],
  [5, "A range, 5% either way"],
  [10, "A range, 10% either way"],
  [15, "A range, 15% either way"],
  [20, "A range, 20% either way"],
  [25, "A range, 25% either way"],
];

function nextCalcId(items: CalcItem[]): string {
  const used = new Set(items.map((it) => it.id));
  let n = items.length + 1;
  while (used.has(`c${n}`)) n++;
  return `c${n}`;
}

function newCalcItem(kind: CalcItemKind, id: string, label = ""): CalcItem {
  if (kind === "number") return { id, kind, label: label || "How many?", unit: "", price: 10, min: 1, max: 100, value: 1 };
  if (kind === "choice") return { id, kind, label: label || "Pick one", times: false, options: [{ label: "Option 1", price: 0 }, { label: "Option 2", price: 50 }] };
  return { id, kind, label: label || "An extra", price: 25 };
}

/** A number box for prices and amounts: keeps what's typed within [min, max]. */
function Num({ value, onChange, min = 0, max = SITE_BLOCK_LIMITS.calcMax, step = 1, label, prefix }: { value: number; onChange: (v: number) => void; min?: number; max?: number; step?: number; label: string; prefix?: string }) {
  return (
    <span className="flex items-center gap-1">
      {prefix ? <span className="text-xs text-muted-foreground">{prefix}</span> : null}
      <input
        type="number"
        className={inputCls}
        value={Number.isFinite(value) ? value : 0}
        min={min}
        max={max}
        step={step}
        aria-label={label}
        onChange={(e) => {
          const n = Number(e.target.value);
          onChange(Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : min);
        }}
      />
    </span>
  );
}

function CalcEditor({
  block,
  onChange,
  type,
}: {
  block: Extract<SiteBlock, { type: "calculator" }>;
  onChange: InspectorProps["onChange"];
  type: (key: string) => (v: string) => void;
}) {
  const L = SITE_BLOCK_LIMITS;
  const items = block.items;
  const setItems = (next: CalcItem[], typing = false) => onChange({ items: next }, typing);
  const setItem = (i: number, next: CalcItem, typing = false) => setItems(items.map((it, j) => (j === i ? next : it)), typing);
  const est = formatEstimate(calcEstimate(block));
  return (
    <>
      <Field label="Heading">
        <Text value={block.heading} max={L.heading} onChange={type("heading")} ai="heading" />
      </Field>
      <Field label="Text above it (optional)">
        <Area value={block.text} max={L.text} rows={2} onChange={type("text")} ai="line" />
      </Field>
      <div className="space-y-2">
        <span className={labelCls}>
          Questions ({items.length}/{L.calcItems})
        </span>
        {items.map((it, i) => (
          <div key={it.id} className="space-y-1.5 rounded-md border border-border p-2">
            <div className="flex items-center gap-1.5">
              <select
                className={cn(inputCls, "w-auto")}
                value={it.kind}
                aria-label="Kind of question"
                onChange={(e) => setItem(i, newCalcItem(e.target.value as CalcItemKind, it.id, it.label))}
              >
                {(Object.keys(CALC_ITEM_LABELS) as CalcItemKind[]).map((k) => (
                  <option key={k} value={k}>
                    {CALC_ITEM_LABELS[k]}
                  </option>
                ))}
              </select>
              <span className="ml-auto flex gap-1">
                <button type="button" className={smallBtn} disabled={i === 0} onClick={() => setItems(swap(items, i, i - 1))} aria-label="Move up">
                  <ArrowUp className="h-3 w-3" />
                </button>
                <button type="button" className={smallBtn} disabled={i === items.length - 1} onClick={() => setItems(swap(items, i, i + 1))} aria-label="Move down">
                  <ArrowDown className="h-3 w-3" />
                </button>
                <button type="button" className={smallBtn} disabled={items.length === 1} onClick={() => setItems(items.filter((_, j) => j !== i))} aria-label="Remove question">
                  <X className="h-3 w-3" />
                </button>
              </span>
            </div>
            <input className={inputCls} value={it.label} maxLength={L.calcLabel} placeholder="The question" aria-label="Question" onChange={(e) => setItem(i, { ...it, label: e.target.value }, true)} />
            {it.kind === "number" ? (
              <div className="grid grid-cols-2 gap-1.5 text-xs">
                <label className="space-y-0.5">
                  <span className="text-muted-foreground">Unit (optional)</span>
                  <input className={inputCls} value={it.unit} maxLength={L.calcUnit} placeholder="ft, sq ft, hours" onChange={(e) => setItem(i, { ...it, unit: e.target.value }, true)} />
                </label>
                <label className="space-y-0.5">
                  <span className="text-muted-foreground">Price for each</span>
                  <Num value={it.price} step={0.01} prefix="$" label="Price for each" onChange={(v) => setItem(i, { ...it, price: v }, true)} />
                </label>
                <label className="space-y-0.5">
                  <span className="text-muted-foreground">Lowest</span>
                  <Num value={it.min} label="Lowest" onChange={(v) => setItem(i, { ...it, min: Math.round(v), max: Math.max(Math.round(v), it.max), value: Math.max(Math.round(v), it.value) }, true)} />
                </label>
                <label className="space-y-0.5">
                  <span className="text-muted-foreground">Highest</span>
                  <Num value={it.max} label="Highest" onChange={(v) => setItem(i, { ...it, max: Math.round(v), min: Math.min(it.min, Math.round(v)), value: Math.min(Math.round(v), it.value) }, true)} />
                </label>
                <label className="col-span-2 space-y-0.5">
                  <span className="text-muted-foreground">Starts at</span>
                  <Num value={it.value} min={it.min} max={it.max} label="Starts at" onChange={(v) => setItem(i, { ...it, value: Math.round(v) }, true)} />
                </label>
              </div>
            ) : it.kind === "choice" ? (
              <div className="space-y-1.5">
                {it.options.map((o, j) => (
                  <div key={j} className="flex items-center gap-1.5">
                    <input
                      className={inputCls}
                      value={o.label}
                      maxLength={L.calcLabel}
                      placeholder={`Choice ${j + 1}`}
                      aria-label={`Choice ${j + 1}`}
                      onChange={(e) => setItem(i, { ...it, options: it.options.map((x, k) => (k === j ? { ...x, label: e.target.value } : x)) }, true)}
                    />
                    <span className="w-28 flex-none">
                      <Num
                        value={o.price}
                        min={it.times ? 0 : -L.calcMax}
                        max={it.times ? L.calcTimesMax : L.calcMax}
                        step={it.times ? 0.05 : 0.01}
                        prefix={it.times ? "×" : "+$"}
                        label={`Price for choice ${j + 1}`}
                        onChange={(v) => setItem(i, { ...it, options: it.options.map((x, k) => (k === j ? { ...x, price: v } : x)) }, true)}
                      />
                    </span>
                    <button type="button" className={smallBtn} disabled={it.options.length === 1} onClick={() => setItem(i, { ...it, options: it.options.filter((_, k) => k !== j) })} aria-label={`Remove choice ${j + 1}`}>
                      <X className="h-3 w-3" />
                    </button>
                  </div>
                ))}
                {it.options.length < L.calcOptions ? (
                  <button type="button" className={smallBtn} onClick={() => setItem(i, { ...it, options: [...it.options, { label: "", price: it.times ? 1 : 0 }] })}>
                    <Plus className="h-3.5 w-3.5" /> Add a choice
                  </button>
                ) : null}
                <div className="flex items-center justify-between gap-2 text-sm">
                  <span>Choices multiply the price</span>
                  <Switch
                    checked={it.times}
                    onCheckedChange={(on) => setItem(i, { ...it, times: on, options: it.options.map((o) => ({ ...o, price: on ? 1 : 0 })) })}
                    aria-label="Choices multiply the price"
                  />
                </div>
                <p className={hintCls}>{it.times ? "×1 keeps the price, ×1.5 is half as much again, ×12 for a year of monthly visits." : "Each choice adds its amount (0 for nothing extra)."}</p>
              </div>
            ) : (
              <label className="block space-y-0.5 text-xs">
                <span className="text-muted-foreground">Adds</span>
                <Num value={it.price} min={-L.calcMax} step={0.01} prefix="$" label="Price of the extra" onChange={(v) => setItem(i, { ...it, price: v }, true)} />
              </label>
            )}
          </div>
        ))}
        {items.length < L.calcItems ? (
          <div className="flex flex-wrap gap-1.5">
            {(Object.keys(CALC_ITEM_LABELS) as CalcItemKind[]).map((k) => (
              <button key={k} type="button" className={smallBtn} onClick={() => setItems([...items, newCalcItem(k, nextCalcId(items))])}>
                <Plus className="h-3.5 w-3.5" /> {CALC_ITEM_LABELS[k]}
              </button>
            ))}
          </div>
        ) : null}
      </div>
      <div className="grid grid-cols-2 gap-2">
        <Field label="Starting price">
          <Num value={block.base} step={0.01} prefix="$" label="Starting price" onChange={(v) => onChange({ base: Math.max(0, v) }, true)} />
        </Field>
        <Field label="Minimum charge">
          <Num value={block.minimum} step={0.01} prefix="$" label="Minimum charge" onChange={(v) => onChange({ minimum: Math.max(0, v) }, true)} />
        </Field>
      </div>
      <Field label="Show the price as">
        <select className={inputCls} value={block.range} onChange={(e) => onChange({ range: Number(e.target.value) })}>
          {(CALC_RANGES.some(([v]) => v === block.range) ? CALC_RANGES : [...CALC_RANGES, [block.range, `A range, ${block.range}% either way`] as [number, string]]).map(([v, l]) => (
            <option key={v} value={v}>
              {l}
            </option>
          ))}
        </select>
      </Field>
      <p className="rounded-md bg-secondary px-2.5 py-2 text-xs text-foreground">
        With the starting answers: <strong>{est}</strong>
      </p>
      <div className="flex items-center justify-between text-sm">
        <span>Show prices next to choices</span>
        <Switch checked={block.showPrices} onCheckedChange={(on) => onChange({ showPrices: on })} aria-label="Show prices next to choices" />
      </div>
      <Field label="Small print (optional)" hint="Under the price, e.g. Plus HST. We confirm the price before we start.">
        <Text value={block.note} max={L.short} onChange={type("note")} />
      </Field>
      <div className="flex items-center justify-between text-sm">
        <span>Visitors can send it to you</span>
        <Switch checked={block.send} onCheckedChange={(on) => onChange({ send: on })} aria-label="Visitors can send it to you" />
      </div>
      {block.send ? (
        <>
          <Field label="Button">
            <Text value={block.submitLabel} max={L.label} onChange={type("submitLabel")} />
          </Field>
          <Field label="Thank-you message" hint="Shows in place of the calculator once it's sent.">
            <Area value={block.successMessage} max={200} rows={2} onChange={type("successMessage")} />
          </Field>
          <Field label="Name in your leads (optional)" hint="Blank uses the heading.">
            <Text value={block.leadLabel} max={120} onChange={type("leadLabel")} />
          </Field>
          <p className={hintCls}>They add their name and a phone or email. It arrives in Everdoer as a lead with their answers and the price they saw, with the same spam checks as your quote form.</p>
        </>
      ) : null}
    </>
  );
}

// ── Countdown ────────────────────────────────────────────────────────────────

/** An ISO instant as a datetime-local value in this browser's time zone ("2026-12-12T17:00"). */
function toLocalInput(iso: string): string {
  const d = new Date(iso);
  if (!Number.isFinite(d.getTime())) return "";
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
}

function browserZone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || "America/Toronto";
  } catch {
    return "America/Toronto";
  }
}

/** "in 6 days", "in 3 hours", "ended". */
function timeLeft(iso: string, now = Date.now()): string {
  const ms = Date.parse(iso) - now;
  if (!Number.isFinite(ms)) return "";
  if (ms <= 0) return "It has ended.";
  const h = ms / 3_600_000;
  if (h < 1) return `That's in ${Math.max(1, Math.round(ms / 60_000))} minutes.`;
  if (h < 48) return `That's in ${Math.round(h)} hours.`;
  return `That's in ${Math.round(h / 24)} days.`;
}

function CountdownEditor({
  block,
  onChange,
  type,
  set,
}: {
  block: Extract<SiteBlock, { type: "countdown" }>;
  onChange: InspectorProps["onChange"];
  type: (key: string) => (v: string) => void;
  set: (key: string) => (v: unknown) => void;
}) {
  const L = SITE_BLOCK_LIMITS;
  return (
    <>
      <Field label="Heading">
        <Text value={block.heading} max={L.heading} onChange={type("heading")} ai="heading" />
      </Field>
      <Field label="Text">
        <Area value={block.text} max={L.short * 2} rows={2} onChange={type("text")} ai="line" />
      </Field>
      <Field label="Ends" hint={timeLeft(block.ends)}>
        <input
          type="datetime-local"
          className={inputCls}
          value={toLocalInput(block.ends)}
          onChange={(e) => {
            const d = new Date(e.target.value);
            if (Number.isFinite(d.getTime())) onChange({ ends: d.toISOString(), zone: browserZone() });
          }}
        />
      </Field>
      <div className="flex items-center justify-between text-sm">
        <span>Show seconds</span>
        <Switch checked={block.seconds} onCheckedChange={(on) => onChange({ seconds: on })} aria-label="Show seconds" />
      </div>
      <LinkEditor link={block.button} onChange={set("button")} />
      <Choice
        label="When it reaches zero"
        value={block.after}
        options={[
          ["hide", "Take it off the page"],
          ["message", "Show a message"],
        ]}
        onChange={(v) => onChange({ after: v })}
      />
      {block.after === "message" ? (
        <Field label="Message">
          <Text value={block.afterText} max={L.countdownAfter} onChange={type("afterText")} placeholder="This offer has ended." />
        </Field>
      ) : null}
    </>
  );
}

// ── Links ────────────────────────────────────────────────────────────────────

type LinkKind = "quote" | "phone" | "web" | "email" | "anchor";

function linkKind(href: string): LinkKind {
  if (!href || href === "#quote") return "quote";
  if (href.startsWith("tel:")) return "phone";
  if (href.startsWith("mailto:")) return "email";
  if (href.startsWith("#")) return "anchor";
  return "web";
}

function hrefFor(kind: LinkKind, raw: string): string {
  const v = raw.trim();
  if (kind === "quote") return "#quote";
  if (kind === "phone") return v ? `tel:${v.replace(/^tel:/, "")}` : "tel:";
  if (kind === "email") return v ? `mailto:${v.replace(/^mailto:/, "")}` : "mailto:";
  if (kind === "anchor") return v ? `#${v.replace(/^#/, "")}` : "#";
  return v;
}

function linkValue(href: string): string {
  return href.replace(/^(tel:|mailto:|#)/, "");
}

function LinkEditor({ link, onChange, allowNone = true }: { link: BlockLink | null; onChange: (next: BlockLink | null) => void; allowNone?: boolean }) {
  const kind = link ? linkKind(link.href) : null;
  return (
    <div className="space-y-2">
      {allowNone ? (
        <div className="flex items-center justify-between">
          <span className={labelCls}>Button</span>
          <Switch checked={Boolean(link)} onCheckedChange={(on) => onChange(on ? { label: "Get a quote", href: "#quote" } : null)} aria-label="Show a button" />
        </div>
      ) : null}
      {link ? (
        <div className="grid gap-2 rounded-md border border-border p-2">
          <Field label="Button text">
            <Text value={link.label} max={SITE_BLOCK_LIMITS.label} onChange={(label) => onChange({ ...link, label })} />
          </Field>
          <Field label="Goes to">
            <select className={inputCls} value={kind ?? "quote"} onChange={(e) => onChange({ ...link, href: hrefFor(e.target.value as LinkKind, "") })}>
              <option value="quote">The quote form on this page</option>
              <option value="phone">A phone number</option>
              <option value="web">A web address</option>
              <option value="email">An email address</option>
              <option value="anchor">A block on this page</option>
            </select>
          </Field>
          {kind && kind !== "quote" ? (
            <input
              className={inputCls}
              value={linkValue(link.href)}
              placeholder={kind === "phone" ? "705 555 0100" : kind === "email" ? "you@example.com" : kind === "anchor" ? "b-abc123" : "https://example.com"}
              onChange={(e) => onChange({ ...link, href: hrefFor(kind, e.target.value) })}
            />
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

// ── Images ───────────────────────────────────────────────────────────────────

function ImageRow({
  image,
  onChange,
  onRemove,
  onUp,
  onDown,
  details = false,
}: {
  image: BlockImage;
  onChange: (img: BlockImage) => void;
  onRemove: () => void;
  onUp?: () => void;
  onDown?: () => void;
  /** Gallery photos: a caption, and the focal point behind "Crop". */
  details?: boolean;
}) {
  const [cropping, setCropping] = useState(false);
  return (
    <div className="space-y-2 rounded-md border border-border p-2">
      <div className="flex gap-2">
        <img src={image.url} alt="" className="h-14 w-16 flex-none rounded object-cover bg-secondary" style={image.focus ? { objectPosition: `${image.focus.x}% ${image.focus.y}%` } : undefined} />
        <div className="min-w-0 flex-1 space-y-1">
          <input className={inputCls} value={image.alt} maxLength={SITE_BLOCK_LIMITS.short} placeholder="Describe the photo (for screen readers)" onChange={(e) => onChange({ ...image, alt: e.target.value })} />
          {details ? (
            <input
              className={inputCls}
              value={image.caption ?? ""}
              maxLength={SITE_BLOCK_LIMITS.imageCaption}
              placeholder="Caption (optional, shown with the photo)"
              aria-label="Caption"
              onChange={(e) => onChange({ ...image, caption: e.target.value || undefined })}
            />
          ) : null}
          <div className="flex gap-1">
            {onUp ? (
              <button type="button" className={smallBtn} onClick={onUp} aria-label="Move up">
                <ArrowUp className="h-3 w-3" />
              </button>
            ) : null}
            {onDown ? (
              <button type="button" className={smallBtn} onClick={onDown} aria-label="Move down">
                <ArrowDown className="h-3 w-3" />
              </button>
            ) : null}
            {details ? (
              <button type="button" className={cn(smallBtn, cropping && "bg-secondary")} aria-expanded={cropping} onClick={() => setCropping((v) => !v)}>
                <Crosshair className="h-3 w-3" /> Crop
              </button>
            ) : null}
            <button type="button" className={smallBtn} onClick={onRemove} aria-label="Remove photo">
              <X className="h-3 w-3" /> Remove
            </button>
          </div>
        </div>
      </div>
      {details && cropping ? <FocusPicker url={image.url} focus={image.focus} onChange={(f) => onChange({ ...image, focus: f })} /> : null}
    </div>
  );
}

function swap<T>(list: T[], i: number, j: number): T[] {
  if (j < 0 || j >= list.length) return list;
  const next = list.slice();
  [next[i], next[j]] = [next[j], next[i]];
  return next;
}

// ── The panel ────────────────────────────────────────────────────────────────

export function BlockInspector({ block, onChange, onRemove, onDuplicate, onCopy, onClose, uploadImage, photos, settingsHref, siteAnimate = null, onPlay }: InspectorProps) {
  const L = SITE_BLOCK_LIMITS;
  const type = (k: string) => (v: unknown) => onChange({ [k]: v }, true);
  const set = (k: string) => (v: unknown) => onChange({ [k]: v });
  const problem = blockProblem(block);
  const b = block as unknown as Record<string, unknown>;

  let body: React.ReactNode = null;
  switch (block.type) {
    case "section":
      body = (
        <div className="space-y-3 text-sm text-muted-foreground">
          <p>We build this section from your business details. Drag it to move it, or hide it.</p>
          <p>
            To change its words, use{" "}
            <a className="text-primary underline" href={settingsHref}>
              Settings → Your website
            </a>
            .
          </p>
        </div>
      );
      break;
    case "text":
      body = (
        <>
          <Field label="Heading">
            <Text value={block.heading} max={L.heading} onChange={type("heading")} ai="heading" />
          </Field>
          <Field label="Text" hint="Leave a blank line between paragraphs.">
            <Area value={block.body} max={L.text} rows={8} onChange={type("body")} ai="paragraph" />
          </Field>
        </>
      );
      break;
    case "image_text":
      body = (
        <>
          <Field label="Heading">
            <Text value={block.heading} max={L.heading} onChange={type("heading")} ai="heading" />
          </Field>
          <Field label="Text">
            <Area value={block.body} max={L.text} rows={6} onChange={type("body")} ai="paragraph" />
          </Field>
          <div>
            <span className={labelCls}>Image</span>
            {block.image ? (
              <ImageRow image={block.image} onChange={(img) => onChange({ image: img }, true)} onRemove={() => onChange({ image: null })} />
            ) : (
              <ImagePicker onPick={(img) => onChange({ image: img })} uploadImage={uploadImage} photos={photos} />
            )}
          </div>
          <Field label="Image side">
            <div className="flex gap-1">
              {(["left", "right"] as const).map((side) => (
                <button key={side} type="button" className={cn(smallBtn, block.imageSide === side && "bg-primary text-primary-foreground border-primary")} onClick={() => onChange({ imageSide: side })}>
                  {side === "left" ? "Left" : "Right"}
                </button>
              ))}
            </div>
          </Field>
          <LinkEditor link={block.button} onChange={set("button")} />
        </>
      );
      break;
    case "gallery":
      body = (
        <>
          <Field label="Heading">
            <Text value={block.heading} max={L.heading} onChange={type("heading")} ai="heading" />
          </Field>
          <div className="space-y-2">
            <span className={labelCls}>
              Photos ({block.images.length}/{L.galleryImages})
            </span>
            {block.images.map((img, i) => (
              <ImageRow
                key={`${img.url}-${i}`}
                image={img}
                details
                onChange={(next) => onChange({ images: block.images.map((x, j) => (j === i ? next : x)) }, true)}
                onRemove={() => onChange({ images: block.images.filter((_, j) => j !== i) })}
                onUp={i > 0 ? () => onChange({ images: swap(block.images, i, i - 1) }) : undefined}
                onDown={i < block.images.length - 1 ? () => onChange({ images: swap(block.images, i, i + 1) }) : undefined}
              />
            ))}
            {block.images.length < L.galleryImages ? <ImagePicker onPick={(img) => onChange({ images: [...block.images, img] })} uploadImage={uploadImage} photos={photos} /> : null}
          </div>
          <Choice label="Style" value={block.style ?? "grid"} options={GALLERY_STYLES.map((g) => [g, GALLERY_STYLE_LABELS[g]])} onChange={(v) => onChange({ style: v, ...(v === "slideshow" ? {} : { autoplay: false }) })} />
          <p className={hintCls}>
            {block.style === "masonry" ? "Whole photos in columns, each its own height." : block.style === "slideshow" ? "One photo at a time with arrows and dots; visitors can swipe." : "Every photo cropped to the same shape. Crop sets which part shows."}
          </p>
          <div className="flex items-center justify-between text-sm">
            <span>Open photos big when clicked</span>
            <Switch checked={block.lightbox !== false} onCheckedChange={(on) => onChange({ lightbox: on })} aria-label="Open photos big when clicked" />
          </div>
          {block.style === "slideshow" ? (
            <div className="flex items-center justify-between text-sm">
              <span>Move on by itself</span>
              <Switch checked={Boolean(block.autoplay)} onCheckedChange={(on) => onChange({ autoplay: on })} aria-label="Move on by itself" />
            </div>
          ) : null}
        </>
      );
      break;
    case "video": {
      const url = typeof b.url === "string" ? b.url : block.videoId ? (block.provider === "vimeo" ? `https://vimeo.com/${block.videoId}` : `https://youtu.be/${block.videoId}`) : "";
      const parsed = parseVideoUrl(url);
      body = (
        <>
          <Field label="YouTube or Vimeo link" hint={url && !parsed ? "That doesn't look like a YouTube or Vimeo link." : "Paste the address of the video."}>
            <Text value={url} max={500} placeholder="https://youtu.be/…" onChange={(v) => onChange({ url: v, provider: undefined, videoId: undefined }, true)} />
          </Field>
          <Field label="Heading">
            <Text value={block.heading} max={L.heading} onChange={type("heading")} ai="heading" />
          </Field>
          <Field label="Caption">
            <Text value={block.caption} max={L.short} onChange={type("caption")} />
          </Field>
        </>
      );
      break;
    }
    case "cta":
      body = (
        <>
          <Field label="Heading">
            <Text value={block.heading} max={L.heading} onChange={type("heading")} ai="heading" />
          </Field>
          <Field label="Text">
            <Area value={block.text} max={L.short * 2} rows={3} onChange={type("text")} ai="paragraph" />
          </Field>
          <LinkEditor link={block.button} onChange={set("button")} />
        </>
      );
      break;
    case "testimonials":
      body = (
        <>
          <Field label="Heading">
            <Text value={block.heading} max={L.heading} onChange={type("heading")} ai="heading" />
          </Field>
          <p className={hintCls}>Use your customers' real words, with their permission.</p>
          {block.items.map((t, i) => (
            <div key={i} className="space-y-1.5 rounded-md border border-border p-2">
              <Area value={t.quote} max={800} rows={3} placeholder="What they said" onChange={(v) => onChange({ items: block.items.map((x, j) => (j === i ? { ...x, quote: v } : x)) }, true)} />
              <div className="grid grid-cols-2 gap-1.5">
                <input className={inputCls} value={t.name} maxLength={80} placeholder="Name" onChange={(e) => onChange({ items: block.items.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)) }, true)} />
                <input className={inputCls} value={t.detail} maxLength={80} placeholder="Town or job (optional)" onChange={(e) => onChange({ items: block.items.map((x, j) => (j === i ? { ...x, detail: e.target.value } : x)) }, true)} />
              </div>
              <button type="button" className={smallBtn} onClick={() => onChange({ items: block.items.filter((_, j) => j !== i) })}>
                <X className="h-3 w-3" /> Remove
              </button>
            </div>
          ))}
          {block.items.length < L.testimonials ? (
            <button type="button" className={smallBtn} onClick={() => onChange({ items: [...block.items, { quote: "", name: "", detail: "" }] })}>
              <Plus className="h-3.5 w-3.5" /> Add a quote
            </button>
          ) : null}
        </>
      );
      break;
    case "buttons":
      body = (
        <>
          <Field label="Heading (optional)">
            <Text value={block.heading} max={L.heading} onChange={type("heading")} ai="heading" />
          </Field>
          {block.items.map((btn, i) => (
            <div key={i} className="space-y-1.5">
              <LinkEditor link={btn} allowNone={false} onChange={(next) => onChange({ items: block.items.map((x, j) => (j === i ? { ...x, ...next } : x)) }, true)} />
              <div className="flex items-center gap-1">
                {(["primary", "secondary"] as const).map((style) => (
                  <button key={style} type="button" className={cn(smallBtn, btn.style === style && "bg-primary text-primary-foreground border-primary")} onClick={() => onChange({ items: block.items.map((x, j) => (j === i ? { ...x, style } : x)) })}>
                    {style === "primary" ? "Filled" : "Outline"}
                  </button>
                ))}
                <button type="button" className={cn(smallBtn, "ml-auto")} onClick={() => onChange({ items: block.items.filter((_, j) => j !== i) })}>
                  <X className="h-3 w-3" /> Remove
                </button>
              </div>
            </div>
          ))}
          {block.items.length < L.buttons ? (
            <button type="button" className={smallBtn} onClick={() => onChange({ items: [...block.items, { label: "Call us", href: "tel:", style: "secondary" }] })}>
              <Plus className="h-3.5 w-3.5" /> Add a button
            </button>
          ) : null}
        </>
      );
      break;
    case "contact":
      body = (
        <>
          <Field label="Heading">
            <Text value={block.heading} max={L.heading} onChange={type("heading")} ai="heading" />
          </Field>
          <Field label="Text (optional)">
            <Area value={block.text} max={L.short * 2} rows={3} onChange={type("text")} ai="paragraph" />
          </Field>
          <div className="space-y-2">
            {(
              [
                ["showPhone", "Show your phone number"],
                ["showArea", "Show your area or address"],
                ["showHours", "Show your hours"],
              ] as const
            ).map(([key, label]) => (
              <div key={key} className="flex items-center justify-between text-sm">
                <span>{label}</span>
                <Switch checked={block[key]} onCheckedChange={(on) => onChange({ [key]: on })} aria-label={label} />
              </div>
            ))}
          </div>
          <Field label="Map" hint="An address or place name. Leave it empty for no map.">
            <Text value={block.mapQuery} max={L.mapQuery} placeholder="123 Main St, Barrie, ON" onChange={type("mapQuery")} />
          </Field>
          <div className="space-y-1.5">
            <span className={labelCls}>Social links</span>
            {block.socials.map((s, i) => (
              <div key={i} className="flex gap-1.5">
                <select className={cn(inputCls, "w-32 flex-none")} value={s.network} onChange={(e) => onChange({ socials: block.socials.map((x, j) => (j === i ? { ...x, network: e.target.value as SocialNetwork } : x)) })}>
                  {SOCIAL_NETWORKS.map((n) => (
                    <option key={n} value={n}>
                      {SOCIAL_LABEL[n]}
                    </option>
                  ))}
                </select>
                <input className={inputCls} value={s.url} placeholder="https://…" onChange={(e) => onChange({ socials: block.socials.map((x, j) => (j === i ? { ...x, url: e.target.value } : x)) }, true)} />
                <button type="button" className={smallBtn} onClick={() => onChange({ socials: block.socials.filter((_, j) => j !== i) })} aria-label="Remove link">
                  <X className="h-3 w-3" />
                </button>
              </div>
            ))}
            {block.socials.length < SOCIAL_NETWORKS.length ? (
              <button
                type="button"
                className={smallBtn}
                onClick={() => onChange({ socials: [...block.socials, { network: SOCIAL_NETWORKS.find((n) => !block.socials.some((s) => s.network === n)) ?? "facebook", url: "" }] })}
              >
                <Plus className="h-3.5 w-3.5" /> Add a link
              </button>
            ) : null}
          </div>
        </>
      );
      break;
    case "beforeafter":
      body = (
        <>
          <Field label="Heading">
            <Text value={block.heading} max={L.heading} onChange={type("heading")} ai="heading" />
          </Field>
          {(["before", "after"] as const).map((side) => (
            <div key={side}>
              <span className={labelCls}>{side === "before" ? "Before photo" : "After photo"}</span>
              {block[side] ? (
                <ImageRow image={block[side]!} onChange={(img) => onChange({ [side]: img }, true)} onRemove={() => onChange({ [side]: null })} />
              ) : (
                <ImagePicker label={side === "before" ? "Add the before photo" : "Add the after photo"} onPick={(img) => onChange({ [side]: img })} uploadImage={uploadImage} photos={photos} />
              )}
            </div>
          ))}
          <Field label="Caption">
            <Text value={block.caption} max={L.short} placeholder="Driveway sealing in Barrie" onChange={type("caption")} />
          </Field>
          <p className={hintCls}>Visitors drag the line (or use the arrow keys) to compare. Photos the same shape and angle work best.</p>
        </>
      );
      break;
    case "stats":
      body = (
        <>
          <Field label="Heading (optional)">
            <Text value={block.heading} max={L.heading} onChange={type("heading")} ai="heading" />
          </Field>
          {block.items.map((it, i) => (
            <div key={i} className="flex gap-1.5">
              <input className={cn(inputCls, "w-28 flex-none")} value={it.value} maxLength={16} placeholder="1,200+" onChange={(e) => onChange({ items: block.items.map((x, j) => (j === i ? { ...x, value: e.target.value } : x)) }, true)} />
              <input className={inputCls} value={it.label} maxLength={60} placeholder="Jobs done" onChange={(e) => onChange({ items: block.items.map((x, j) => (j === i ? { ...x, label: e.target.value } : x)) }, true)} />
              <button type="button" className={smallBtn} onClick={() => onChange({ items: block.items.filter((_, j) => j !== i) })} aria-label="Remove">
                <X className="h-3 w-3" />
              </button>
            </div>
          ))}
          {block.items.length < L.statsItems ? (
            <button type="button" className={smallBtn} onClick={() => onChange({ items: [...block.items, { value: "", label: "" }] })}>
              <Plus className="h-3.5 w-3.5" /> Add a number
            </button>
          ) : null}
          <div className="flex items-center justify-between text-sm">
            <span>Count up as they scroll into view</span>
            <Switch checked={block.count} onCheckedChange={(on) => onChange({ count: on })} aria-label="Count up" />
          </div>
        </>
      );
      break;
    case "pricing":
      body = (
        <>
          <Field label="Heading">
            <Text value={block.heading} max={L.heading} onChange={type("heading")} ai="heading" />
          </Field>
          <Field label="Line under the heading (optional)">
            <Text value={block.text} max={L.short} onChange={type("text")} />
          </Field>
          {block.items.map((it, i) => {
            const setPlan = (patch: Partial<typeof it>, typing = true) => onChange({ items: block.items.map((x, j) => (j === i ? { ...x, ...patch } : x)) }, typing);
            return (
              <div key={i} className="space-y-1.5 rounded-md border border-border p-2">
                <input className={inputCls} value={it.name} maxLength={40} placeholder="Plan name" onChange={(e) => setPlan({ name: e.target.value })} />
                <div className="grid grid-cols-2 gap-1.5">
                  <input className={inputCls} value={it.price} maxLength={20} placeholder="$450" onChange={(e) => setPlan({ price: e.target.value })} />
                  <input className={inputCls} value={it.period} maxLength={30} placeholder="per season" onChange={(e) => setPlan({ period: e.target.value })} />
                </div>
                <Area value={it.features.join("\n")} max={900} rows={3} placeholder={"One per line\nSalt included"} onChange={(v) => setPlan({ features: v.split("\n").slice(0, L.pricingFeatures) })} />
                <div className="grid grid-cols-2 gap-1.5">
                  <input className={inputCls} value={it.button?.label ?? ""} maxLength={L.label} placeholder="Button: Get a quote" onChange={(e) => setPlan({ button: e.target.value || it.button?.href ? { label: e.target.value, href: it.button?.href ?? "#quote" } : null })} />
                  <input className={inputCls} value={it.button?.href ?? ""} placeholder="#quote" onChange={(e) => setPlan({ button: { label: it.button?.label ?? "", href: e.target.value.trim() } })} />
                </div>
                <div className="flex items-center justify-between text-sm">
                  <span>Most popular</span>
                  <Switch checked={it.featured} onCheckedChange={(on) => setPlan({ featured: on }, false)} aria-label="Most popular" />
                </div>
                <button type="button" className={smallBtn} onClick={() => onChange({ items: block.items.filter((_, j) => j !== i) })}>
                  <X className="h-3 w-3" /> Remove plan
                </button>
              </div>
            );
          })}
          {block.items.length < L.pricingItems ? (
            <button type="button" className={smallBtn} onClick={() => onChange({ items: [...block.items, { name: "", price: "", period: "", features: [], button: { label: "Get a quote", href: "#quote" }, featured: false }] })}>
              <Plus className="h-3.5 w-3.5" /> Add a plan
            </button>
          ) : null}
        </>
      );
      break;
    case "team":
      body = (
        <>
          <Field label="Heading">
            <Text value={block.heading} max={L.heading} onChange={type("heading")} ai="heading" />
          </Field>
          {block.items.map((it, i) => {
            const setPerson = (patch: Partial<typeof it>, typing = true) => onChange({ items: block.items.map((x, j) => (j === i ? { ...x, ...patch } : x)) }, typing);
            return (
              <div key={i} className="space-y-1.5 rounded-md border border-border p-2">
                {it.photo ? (
                  <ImageRow image={it.photo} onChange={(img) => setPerson({ photo: img })} onRemove={() => setPerson({ photo: null }, false)} />
                ) : (
                  <ImagePicker label="Add a photo" onPick={(img) => setPerson({ photo: img }, false)} uploadImage={uploadImage} photos={photos} />
                )}
                <div className="grid grid-cols-2 gap-1.5">
                  <input className={inputCls} value={it.name} maxLength={60} placeholder="Name" onChange={(e) => setPerson({ name: e.target.value })} />
                  <input className={inputCls} value={it.role} maxLength={60} placeholder="Role" onChange={(e) => setPerson({ role: e.target.value })} />
                </div>
                <Area value={it.bio} max={300} rows={2} placeholder="A line about them (optional)" onChange={(v) => setPerson({ bio: v })} />
                <button type="button" className={smallBtn} onClick={() => onChange({ items: block.items.filter((_, j) => j !== i) })}>
                  <X className="h-3 w-3" /> Remove
                </button>
              </div>
            );
          })}
          {block.items.length < L.teamItems ? (
            <button type="button" className={smallBtn} onClick={() => onChange({ items: [...block.items, { name: "", role: "", bio: "", photo: null }] })}>
              <Plus className="h-3.5 w-3.5" /> Add a person
            </button>
          ) : null}
        </>
      );
      break;
    case "features":
      body = (
        <>
          <Field label="Heading">
            <Text value={block.heading} max={L.heading} onChange={type("heading")} ai="heading" />
          </Field>
          {block.items.map((it, i) => {
            const setItem = (patch: Partial<typeof it>, typing = true) => onChange({ items: block.items.map((x, j) => (j === i ? { ...x, ...patch } : x)) }, typing);
            return (
              <div key={i} className="space-y-1.5 rounded-md border border-border p-2">
                <div className="flex flex-wrap gap-1" role="group" aria-label="Icon">
                  {FEATURE_ICONS.map((icon) => (
                    <button
                      key={icon}
                      type="button"
                      title={FEATURE_ICON_LABELS[icon]}
                      aria-label={FEATURE_ICON_LABELS[icon]}
                      aria-pressed={it.icon === icon}
                      className={cn("grid h-7 w-7 place-items-center rounded border border-border hover:bg-secondary [&_svg]:h-4 [&_svg]:w-4", it.icon === icon && "border-primary bg-primary/10 text-primary")}
                      onClick={() => setItem({ icon }, false)}
                      dangerouslySetInnerHTML={{ __html: featureIconSvg(icon) }}
                    />
                  ))}
                </div>
                <input className={inputCls} value={it.title} maxLength={60} placeholder="Fully insured" onChange={(e) => setItem({ title: e.target.value })} />
                <Area value={it.text} max={240} rows={2} placeholder="A short line" ai="line" onChange={(v) => setItem({ text: v })} />
                <button type="button" className={smallBtn} onClick={() => onChange({ items: block.items.filter((_, j) => j !== i) })}>
                  <X className="h-3 w-3" /> Remove
                </button>
              </div>
            );
          })}
          {block.items.length < L.featureItems ? (
            <button type="button" className={smallBtn} onClick={() => onChange({ items: [...block.items, { icon: "check", title: "", text: "" }] })}>
              <Plus className="h-3.5 w-3.5" /> Add a point
            </button>
          ) : null}
        </>
      );
      break;
    case "logos":
      body = (
        <>
          <Field label="Heading (optional)">
            <Text value={block.heading} max={L.heading} onChange={type("heading")} ai="heading" />
          </Field>
          <div className="space-y-2">
            <span className={labelCls}>
              Logos ({block.images.length}/{L.logoImages})
            </span>
            {block.images.map((im, i) => (
              <ImageRow
                key={`${im.url}-${i}`}
                image={im}
                onChange={(next) => onChange({ images: block.images.map((x, j) => (j === i ? next : x)) }, true)}
                onRemove={() => onChange({ images: block.images.filter((_, j) => j !== i) })}
                onUp={i > 0 ? () => onChange({ images: swap(block.images, i, i - 1) }) : undefined}
                onDown={i < block.images.length - 1 ? () => onChange({ images: swap(block.images, i, i + 1) }) : undefined}
              />
            ))}
            {block.images.length < L.logoImages ? <ImagePicker label="Add a logo" onPick={(img) => onChange({ images: [...block.images, img] })} uploadImage={uploadImage} photos={photos} /> : null}
          </div>
          <div className="flex items-center justify-between text-sm">
            <span>Grey until the pointer is over them</span>
            <Switch checked={block.grayscale} onCheckedChange={(on) => onChange({ grayscale: on })} aria-label="Grey logos" />
          </div>
          <p className={hintCls}>Describe each logo (WSIB, BBB…) so screen readers and Google know what it is.</p>
        </>
      );
      break;
    case "map":
      body = (
        <>
          <Field label="Heading (optional)">
            <Text value={block.heading} max={L.heading} onChange={type("heading")} ai="heading" />
          </Field>
          <Field label="Address or place" hint="Anything Google Maps understands: a street address, a town, a business name.">
            <Text value={block.address} max={160} placeholder="123 Main St, Barrie, ON" onChange={type("address")} />
          </Field>
          <div>
            <div className="mb-1 flex items-center justify-between text-xs">
              <span className="font-medium text-foreground">Height</span>
              <span className="text-muted-foreground">{block.height}px</span>
            </div>
            <input type="range" aria-label="Map height" className="w-full accent-[hsl(var(--primary))]" min={200} max={800} step={20} value={block.height} onChange={(e) => onChange({ height: Number(e.target.value) }, true)} />
          </div>
        </>
      );
      break;
    case "spacer":
      body = (
        <>
          <div>
            <div className="mb-1 flex items-center justify-between text-xs">
              <span className="font-medium text-foreground">Space</span>
              <span className="text-muted-foreground">{block.height}px</span>
            </div>
            <input type="range" aria-label="Space" className="w-full accent-[hsl(var(--primary))]" min={8} max={L.spacerMax} step={4} value={block.height} onChange={(e) => onChange({ height: Number(e.target.value) }, true)} />
          </div>
          <div className="flex items-center justify-between text-sm">
            <span>A thin line across</span>
            <Switch checked={block.line} onCheckedChange={(on) => onChange({ line: on })} aria-label="Line" />
          </div>
        </>
      );
      break;
    case "marquee":
      body = (
        <>
          <Field label="Heading (optional)">
            <Text value={block.heading} max={L.heading} onChange={type("heading")} ai="heading" />
          </Field>
          <span className={labelCls}>Words that scroll</span>
          {block.items.map((it, i) => (
            <div key={i} className="flex gap-1.5">
              <input className={inputCls} value={it.text} maxLength={L.marqueeItem} placeholder="Free estimates" onChange={(e) => onChange({ items: block.items.map((x, j) => (j === i ? { text: e.target.value } : x)) }, true)} />
              <button type="button" className={smallBtn} onClick={() => onChange({ items: block.items.filter((_, j) => j !== i) })} aria-label="Remove">
                <X className="h-3 w-3" />
              </button>
            </div>
          ))}
          {block.items.length < L.marqueeItems ? (
            <button type="button" className={smallBtn} onClick={() => onChange({ items: [...block.items, { text: "" }] })}>
              <Plus className="h-3.5 w-3.5" /> Add words
            </button>
          ) : null}
          <Choice
            label="Speed"
            value={block.speed}
            options={[
              ["slow", "Slow"],
              ["normal", "Normal"],
              ["fast", "Fast"],
            ]}
            onChange={(v) => onChange({ speed: v })}
          />
          <Choice
            label="Size"
            value={block.size}
            options={[
              ["small", "Small"],
              ["large", "Large"],
            ]}
            onChange={(v) => onChange({ size: v })}
          />
          <Choice
            label="Between the words"
            value={block.separator}
            options={(Object.keys(MARQUEE_SEPARATORS) as MarqueeSeparator[]).map((k) => [k, k === "none" ? "Nothing" : MARQUEE_SEPARATORS[k]])}
            onChange={(v) => onChange({ separator: v })}
          />
          <div className="flex items-center justify-between text-sm">
            <span>Scroll left to right</span>
            <Switch checked={block.reverse} onCheckedChange={(on) => onChange({ reverse: on })} aria-label="Scroll left to right" />
          </div>
          <p className={hintCls}>It pauses under the pointer, has a pause button, and stays still for visitors who ask for less motion.</p>
        </>
      );
      break;
    case "accordion":
      body = (
        <>
          <Field label="Heading">
            <Text value={block.heading} max={L.heading} onChange={type("heading")} ai="heading" />
          </Field>
          {block.items.map((it, i) => (
            <div key={i} className="space-y-1.5 rounded-md border border-border p-2">
              <input className={inputCls} value={it.title} maxLength={L.accordionTitle} placeholder="Title" onChange={(e) => onChange({ items: block.items.map((x, j) => (j === i ? { ...x, title: e.target.value } : x)) }, true)} />
              <Area value={it.body} max={L.accordionBody} rows={3} placeholder="What opens underneath" ai="answer" onChange={(v) => onChange({ items: block.items.map((x, j) => (j === i ? { ...x, body: v } : x)) }, true)} />
              <button type="button" className={smallBtn} onClick={() => onChange({ items: block.items.filter((_, j) => j !== i) })}>
                <X className="h-3 w-3" /> Remove
              </button>
            </div>
          ))}
          {block.items.length < L.accordionItems ? (
            <button type="button" className={smallBtn} onClick={() => onChange({ items: [...block.items, { title: "", body: "" }] })}>
              <Plus className="h-3.5 w-3.5" /> Add an item
            </button>
          ) : null}
          <div className="flex items-center justify-between text-sm">
            <span>First item starts open</span>
            <Switch checked={block.openFirst} onCheckedChange={(on) => onChange({ openFirst: on })} aria-label="First item starts open" />
          </div>
          <p className={hintCls}>All items show open here so you can edit them; visitors click to open.</p>
        </>
      );
      break;
    case "form":
      body = <FormEditor block={block} onChange={onChange} type={type} />;
      break;
    case "calculator":
      body = <CalcEditor block={block} onChange={onChange} type={type} />;
      break;
    case "countdown":
      body = <CountdownEditor block={block} onChange={onChange} type={type} set={set} />;
      break;
    case "embed":
      body = (
        <>
          <Field label="Heading (optional)">
            <Text value={block.heading} max={L.heading} onChange={type("heading")} ai="heading" />
          </Field>
          <Field label="Code" hint="HTML from a booking tool, form, calendar or widget. It runs in a sealed box, so it can't change the rest of your page.">
            <Area value={block.html} max={L.embedHtml} rows={10} mono placeholder="<iframe src=…></iframe>" onChange={type("html")} />
          </Field>
          <Field label="Height (pixels)">
            <input
              type="number"
              className={inputCls}
              min={L.embedHeightMin}
              max={L.embedHeightMax}
              value={block.height}
              onChange={(e) => onChange({ height: Math.min(L.embedHeightMax, Math.max(L.embedHeightMin, Number(e.target.value) || 400)) }, true)}
            />
          </Field>
        </>
      );
      break;
  }

  return (
    <div className="flex h-full flex-col">
      <div className="flex items-start justify-between gap-2 border-b border-border px-4 py-3">
        <div className="min-w-0">
          <p className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">{blockKind(block)}</p>
          <h3 className="truncate text-sm font-semibold text-foreground">{blockTitle(block)}</h3>
        </div>
        <button type="button" className="rounded p-1 text-muted-foreground hover:bg-secondary" onClick={onClose} aria-label="Close">
          <X className="h-4 w-4" />
        </button>
      </div>
      <div className="flex-1 space-y-4 overflow-y-auto px-4 py-4">
        {problem ? <p className="rounded-md bg-amber-500/10 px-2.5 py-2 text-xs text-amber-800 dark:text-amber-300">{problem} It won't show until then.</p> : null}
        {body}
        <details className="group rounded-md border border-border" open={block.type === "section"}>
          <summary className="cursor-pointer select-none px-3 py-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">Size and layout</summary>
          <div className="border-t border-border px-3 py-3">
            <LayoutEditor
              type={block.type}
              layout={block.layout}
              photos={photos}
              uploadImage={uploadImage}
              onChange={(patch, typing) => onChange({ layout: mergeLayout(block.layout, patch) }, typing)}
            />
          </div>
        </details>
        <details className="group rounded-md border border-border">
          <summary className="cursor-pointer select-none px-3 py-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">Effects</summary>
          <div className="border-t border-border px-3 py-3">
            <EffectsEditor
              type={block.type}
              layout={block.layout}
              siteAnimate={siteAnimate}
              onPlay={() => onPlay?.()}
              onChange={(patch) => onChange({ layout: mergeLayout(block.layout, patch) })}
            />
          </div>
        </details>
        <details className="group rounded-md border border-border">
          <summary className="cursor-pointer select-none px-3 py-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">Background art</summary>
          <div className="border-t border-border px-3 py-3">
            <ArtEditor layout={block.layout} onChange={(patch, typing) => onChange({ layout: mergeLayout(block.layout, patch) }, typing)} />
          </div>
        </details>
        <details className="group rounded-md border border-border">
          <summary className="cursor-pointer select-none px-3 py-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">Dividers</summary>
          <div className="border-t border-border px-3 py-3">
            <DividerEditor layout={block.layout} onChange={(patch) => onChange({ layout: mergeLayout(block.layout, patch) })} />
          </div>
        </details>
        {block.type !== "section" ? (
          <div>
            <span className={labelCls}>Colour style</span>
            <div className="flex gap-1">
              {BLOCK_TONES.map((t) => (
                <button key={t} type="button" className={cn(smallBtn, block.tone === t && "bg-primary text-primary-foreground border-primary")} onClick={() => onChange({ tone: t })}>
                  {TONE_LABEL[t]}
                </button>
              ))}
            </div>
          </div>
        ) : null}
      </div>
      <div className="flex flex-wrap items-center gap-2 border-t border-border px-4 py-3">
        <div className="flex items-center gap-2 text-sm">
          <Switch checked={!block.hidden} onCheckedChange={(on) => onChange({ hidden: !on })} aria-label="Show on the page" />
          <span className="text-muted-foreground">{block.hidden ? <span className="inline-flex items-center gap-1"><EyeOff className="h-3.5 w-3.5" /> Hidden</span> : "Showing"}</span>
        </div>
        {block.type !== "section" ? (
          <div className="ml-auto flex gap-1.5">
            {onCopy ? (
              <button type="button" className={smallBtn} onClick={onCopy} title="Copy to paste on another page (⌘C)">
                <ClipboardCopy className="h-3.5 w-3.5" /> Copy
              </button>
            ) : null}
            <button type="button" className={smallBtn} onClick={onDuplicate} title="⌘D">
              <Copy className="h-3.5 w-3.5" /> Duplicate
            </button>
            <button type="button" className={cn(smallBtn, "text-destructive")} onClick={onRemove}>
              <Trash2 className="h-3.5 w-3.5" /> Delete
            </button>
          </div>
        ) : null}
      </div>
    </div>
  );
}
