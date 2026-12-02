/**
 * Templates for the site builder (docs/site-builder.md → "Templates"): ready-made pages, ready-made
 * blocks and whole-site styles. Pages and blocks are filled from what the site already knows
 * (the business's name, its services and their one-liners, its questions, its steps and its
 * photos), never from invented claims; anything the site doesn't have is left out or left for the
 * owner to fill in. PURE: no React, no network.
 */
import { blockTemplate, pageSlug, SITE_BLOCK_LIMITS, type BlockLayout, type CustomBlockType, type SiteBlock, type SiteCustomPage } from "@/lib/site-blocks";
import type { SiteDesign } from "@/lib/site-design";
import type { FeatureIcon } from "@/lib/site-feature-icons";
import type { SiteThemeChoice } from "@/lib/site-style";

/** What the templates draw on (from the builder's view of the site). */
export interface TemplateContext {
  name: string;
  about: string;
  services: Array<{ label: string; blurb: string }>;
  faqs: Array<{ question: string; answer: string }>;
  steps: Array<{ title: string; text: string }>;
  photos: string[];
}

/** A block before it has an id: its type and the fields that differ from the type's template. */
export interface BlockDraft {
  type: CustomBlockType;
  fields?: Record<string, unknown>;
  layout?: BlockLayout;
}

const L = SITE_BLOCK_LIMITS;
const clip = (s: string, max: number) => (s.length > max ? `${s.slice(0, max - 1).trimEnd()}…` : s);
const STEP_ICONS: FeatureIcon[] = ["calendar_check", "truck", "thumbs_up", "check", "star", "award"];
const quote = { label: "Get a quote", href: "#quote" };

function photo(ctx: TemplateContext, i = 0): { url: string; alt: string } | null {
  const url = ctx.photos[i];
  return url ? { url, alt: `Work by ${ctx.name}` } : null;
}

function serviceList(ctx: TemplateContext): string {
  const labels = ctx.services.map((s) => s.label);
  if (!labels.length) return "";
  if (labels.length === 1) return labels[0];
  return `${labels.slice(0, -1).join(", ")} and ${labels[labels.length - 1]}`;
}

// ── Pieces ───────────────────────────────────────────────────────────────────

function servicesFeatures(ctx: TemplateContext, heading = "What we do", max: number = L.featureItems): BlockDraft | null {
  if (!ctx.services.length) return null;
  return {
    type: "features",
    fields: { heading, items: ctx.services.slice(0, max).map((s) => ({ icon: "check", title: clip(s.label, 60), text: clip(s.blurb, 240) })) },
    layout: { columns: ctx.services.length >= 3 ? 3 : 2, stagger: true },
  };
}

function stepsFeatures(ctx: TemplateContext, heading = "How it works"): BlockDraft | null {
  if (!ctx.steps.length) return null;
  return {
    type: "features",
    fields: { heading, items: ctx.steps.slice(0, L.featureItems).map((s, i) => ({ icon: STEP_ICONS[i % STEP_ICONS.length], title: clip(s.title, 60), text: clip(s.text, 240) })) },
    layout: { columns: Math.min(4, Math.max(2, ctx.steps.length)), stagger: true },
  };
}

function faqAccordion(ctx: TemplateContext, heading = "Questions", max: number = L.accordionItems, openFirst = false): BlockDraft | null {
  if (!ctx.faqs.length) return null;
  return {
    type: "accordion",
    fields: { heading, openFirst, items: ctx.faqs.slice(0, max).map((q) => ({ title: clip(q.question, L.accordionTitle), body: clip(q.answer, L.accordionBody) })) },
  };
}

function photoGallery(ctx: TemplateContext, heading: string, max: number): BlockDraft {
  return {
    type: "gallery",
    fields: { heading, images: ctx.photos.slice(0, max).map((url, i) => photo(ctx, i)).filter(Boolean) },
    layout: { columns: 3, hoverZoom: true },
  };
}

function ctaBand(heading: string, button = quote): BlockDraft {
  return { type: "cta", fields: { tone: "brand", heading, text: "", button } };
}

function contactForm(ctx: TemplateContext, heading: string, leadLabel: string): BlockDraft {
  const fields: Array<Record<string, unknown>> = [
    { id: "f1", type: "name", label: "Your name", required: true },
    { id: "f2", type: "phone", label: "Phone", required: false },
    { id: "f3", type: "email", label: "Email", required: false },
  ];
  if (ctx.services.length >= 2) fields.push({ id: "f4", type: "select", label: "What do you need?", required: false, options: ctx.services.slice(0, L.formOptions).map((s) => clip(s.label, L.formOption)) });
  fields.push({ id: "f5", type: "textarea", label: "Tell us about the job", required: false, placeholder: "Address, size, timing" });
  return { type: "form", fields: { heading, fields, leadLabel }, layout: { width: "narrow" } };
}

const compact = (list: Array<BlockDraft | null>): BlockDraft[] => list.filter((b): b is BlockDraft => Boolean(b));

// ── Page templates ───────────────────────────────────────────────────────────

export interface PageTemplate {
  id: string;
  label: string;
  description: string;
  /** The new page's title (and address). */
  title: string;
  /** The quote form at the bottom (off where the page has its own form). */
  showQuote: boolean;
  build: (ctx: TemplateContext) => BlockDraft[];
}

export const PAGE_TEMPLATES: readonly PageTemplate[] = [
  {
    id: "blank",
    label: "Blank page",
    description: "One text block to start from",
    title: "New page",
    showQuote: true,
    build: () => [{ type: "text" }],
  },
  {
    id: "about",
    label: "About us",
    description: "Your story, how you work and a button to get in touch",
    title: "About us",
    showQuote: true,
    build: (ctx) =>
      compact([
        { type: "text", fields: { heading: `About ${ctx.name}`, body: ctx.about || "Tell visitors how you started, who does the work and what you care about." } },
        photo(ctx) ? { type: "image_text", fields: { heading: "Our work", body: serviceList(ctx) ? `We do ${serviceList(ctx)}.` : "", image: photo(ctx), imageSide: "right", button: null } } : null,
        stepsFeatures(ctx, "How we work"),
        ctaBand("Want to work with us?"),
      ]),
  },
  {
    id: "services",
    label: "Services",
    description: "Everything you do, with questions people ask",
    title: "Services",
    showQuote: true,
    build: (ctx) => compact([servicesFeatures(ctx) ?? { type: "features", fields: { heading: "What we do" } }, stepsFeatures(ctx), faqAccordion(ctx, "Questions", 6), ctaBand("Not sure what you need? Ask us.")]),
  },
  {
    id: "contact",
    label: "Contact",
    description: "Phone, hours, map and a message form",
    title: "Contact",
    showQuote: false,
    build: (ctx) => [
      { type: "contact", fields: { heading: "Get in touch", text: "Call, text or send us a message below." } },
      contactForm(ctx, "Send us a message", "Contact page"),
    ],
  },
  {
    id: "landing",
    label: "Landing page",
    description: "For ads and flyers: one offer, the details and a form",
    title: "Get a quote",
    showQuote: false,
    build: (ctx) => {
      const first = ctx.services[0];
      return compact([
        {
          type: "image_text",
          fields: { heading: first ? clip(first.label, L.heading) : ctx.name, body: first?.blurb ?? "", image: photo(ctx), imageSide: "right", button: { label: "Get a quote", href: "#lp-form" } },
          layout: { space: 72 },
        },
        servicesFeatures(ctx, "What we do", 6),
        faqAccordion(ctx, "Questions", 5),
        contactForm(ctx, "Ask for a quote", "Landing page"),
      ]);
    },
  },
  {
    id: "faq",
    label: "Questions",
    description: "Every question and answer on one page",
    title: "Questions and answers",
    showQuote: true,
    build: (ctx) => compact([faqAccordion(ctx, "Questions people ask", L.accordionItems, true) ?? { type: "accordion" }, ctaBand("Still have a question?", { label: "Ask us", href: "#quote" })]),
  },
  {
    id: "work",
    label: "Our work",
    description: "A big gallery of your photos",
    title: "Our work",
    showQuote: true,
    build: (ctx) => [photoGallery(ctx, "Recent jobs", L.galleryImages), ctaBand("Like what you see?")],
  },
];

// ── Ready-made blocks ────────────────────────────────────────────────────────

export interface SectionPreset {
  id: string;
  label: string;
  description: string;
  /** The block type it makes (for its icon). */
  type: CustomBlockType;
  /** Null when the site has what it needs; else why it can't be added yet. */
  missing: (ctx: TemplateContext) => string | null;
  build: (ctx: TemplateContext) => BlockDraft;
}

export const SECTION_PRESETS: readonly SectionPreset[] = [
  {
    id: "services",
    label: "Your services",
    description: "Cards for each service, with its one-liner",
    type: "features",
    missing: (ctx) => (ctx.services.length ? null : "Add services in Settings first"),
    build: (ctx) => ({ ...servicesFeatures(ctx)!, fields: { ...servicesFeatures(ctx)!.fields, tone: "tinted" } }),
  },
  {
    id: "steps",
    label: "How it works",
    description: "Your steps, side by side",
    type: "features",
    missing: (ctx) => (ctx.steps.length ? null : "Your site has no steps yet"),
    build: (ctx) => stepsFeatures(ctx)!,
  },
  {
    id: "faq",
    label: "Questions",
    description: "Your questions and answers, opening one at a time",
    type: "accordion",
    missing: (ctx) => (ctx.faqs.length ? null : "Your site has no questions yet"),
    build: (ctx) => faqAccordion(ctx, "Questions", 8, true)!,
  },
  {
    id: "photo-banner",
    label: "Photo banner",
    description: "A big photo, a heading and a quote button",
    type: "cta",
    missing: (ctx) => (ctx.photos.length ? null : "Add a photo in Settings first"),
    build: (ctx) => ({
      type: "cta",
      fields: { tone: "plain", heading: "Get a price for your job", text: "", button: quote },
      layout: { bgImage: ctx.photos[0], bgDim: 55, ink: "light", minHeight: 420, width: "narrow", animate: "rise" },
    }),
  },
  {
    id: "recent-work",
    label: "Recent work",
    description: "Six of your photos in a grid",
    type: "gallery",
    missing: (ctx) => (ctx.photos.length ? null : "Add a photo in Settings first"),
    build: (ctx) => photoGallery(ctx, "Recent work", 6),
  },
  {
    id: "about-photo",
    label: "About us",
    description: "Your story beside a photo",
    type: "image_text",
    missing: () => null,
    build: (ctx) => ({ type: "image_text", fields: { heading: `About ${ctx.name}`, body: ctx.about || "Tell visitors who you are.", image: photo(ctx), imageSide: "left", button: null } }),
  },
  {
    id: "ticker",
    label: "Scrolling services",
    description: "Your services rolling across the page",
    type: "marquee",
    missing: (ctx) => (ctx.services.length ? null : "Add services in Settings first"),
    build: (ctx) => ({ type: "marquee", fields: { items: ctx.services.slice(0, L.marqueeItems).map((s) => ({ text: clip(s.label, L.marqueeItem) })) } }),
  },
  {
    id: "cta-wave",
    label: "Call to action",
    description: "A coloured band with a wave and a big button",
    type: "cta",
    missing: () => null,
    build: () => ({ ...ctaBand("Ready when you are"), layout: { dividerTop: { shape: "wave", height: 60 }, space: 88, animate: "zoom" } }),
  },
  {
    id: "message-form",
    label: "Message form",
    description: "Name, phone, email and the job, sent to you as a lead",
    type: "form",
    missing: () => null,
    build: (ctx) => ({ ...contactForm(ctx, "Send us a message", ""), fields: { ...contactForm(ctx, "Send us a message", "").fields, tone: "tinted" } }),
  },
  {
    id: "price-calculator",
    label: "Instant estimate",
    description: "Visitors pick options and see a price, then send it to you",
    type: "calculator",
    missing: () => null,
    build: (ctx) => ({
      type: "calculator",
      fields: {
        heading: "Get an instant estimate",
        ...(ctx.services.length >= 2
          ? {
              items: [
                { id: "c1", kind: "choice", label: "What do you need?", times: false, options: ctx.services.slice(0, L.calcOptions).map((s, i) => ({ label: clip(s.label, L.calcLabel), price: i === 0 ? 0 : 100 })) },
                { id: "c2", kind: "number", label: "Size", unit: "sq ft", price: 1, min: 100, max: 5000, value: 500 },
                { id: "c3", kind: "extra", label: "Rush job (this week)", price: 75 },
              ],
            }
          : {}),
      },
    }),
  },
  {
    id: "find-us",
    label: "Find us",
    description: "Phone, hours and your area with a map",
    type: "contact",
    missing: () => null,
    build: () => ({ type: "contact", fields: { heading: "Find us" } }),
  },
];

// ── Making them ──────────────────────────────────────────────────────────────

/** A drafted block with a real id: the type's template, then the draft's fields and layout. */
export function blockFromDraft(draft: BlockDraft, id: string): SiteBlock {
  const block: Record<string, unknown> = { ...blockTemplate(draft.type, id), ...(draft.fields ?? {}), id };
  if (draft.layout && Object.keys(draft.layout).length) block.layout = { ...draft.layout };
  return block as unknown as SiteBlock;
}

/**
 * A new page from a template: unique address, fresh block ids (`newId` gets the ids taken so
 * far). The landing page's button points at its own form.
 */
export function pageFromTemplate(template: PageTemplate, ctx: TemplateContext, pages: SiteCustomPage[], pageId: string, newId: (taken: string[]) => string): SiteCustomPage {
  const base = pageSlug(template.title) || "page";
  const paths = new Set(pages.map((p) => p.path));
  let path = base;
  for (let n = 2; paths.has(path); n += 1) path = `${base}-${n}`;
  const taken: string[] = [];
  const blocks = template.build(ctx).map((d) => {
    const id = newId(taken);
    taken.push(id);
    return blockFromDraft(d, id);
  });
  // "#lp-form" (the landing page's button) → the page's own form block.
  const form = blocks.find((b) => b.type === "form");
  for (const b of blocks) {
    const r = b as unknown as { button?: { label: string; href: string } | null };
    if (r.button?.href === "#lp-form") r.button = { ...r.button, href: form ? `#b-${form.id}` : "#quote" };
  }
  return { id: pageId, path, title: template.title, description: "", showQuote: template.showQuote, hidden: false, blocks: blocks as SiteCustomPage["blocks"] };
}

// ── Whole-site styles ────────────────────────────────────────────────────────

export interface StylePreset {
  id: string;
  label: string;
  note: string;
  theme: SiteThemeChoice;
  color: string;
  design: SiteDesign;
}

/** One click sets the look, the main colour and the site design (fonts, buttons, corners, motion). */
export const STYLE_PRESETS: readonly StylePreset[] = [
  { id: "truck-door", label: "Truck door", note: "Navy and orange, tall capitals", theme: "bold", color: "#13283b", design: { fonts: "oswald", accent: "#e07a1f", buttons: "square", headingCase: "upper", radius: 4, animate: "rise" } },
  { id: "fresh", label: "Fresh and friendly", note: "Teal and yellow, round buttons", theme: "clean", color: "#0f766e", design: { fonts: "poppins", accent: "#f59e0b", buttons: "pill", radius: 20, animate: "fade", buttonHover: "lift" } },
  { id: "upscale", label: "Upscale", note: "Forest green, serif headings", theme: "classic", color: "#1f3a2e", design: { fonts: "fraunces", accent: "#111827", buttons: "square", radius: 2, animate: "fade", animSpeed: "slow" } },
  { id: "modern", label: "Modern", note: "Blue, crisp type, soft shadows", theme: "clean", color: "#1d4ed8", design: { fonts: "space-grotesk", accent: "#2563eb", buttons: "rounded", radius: 12, buttonStyle: "shadow", animate: "slide" } },
  { id: "warm-local", label: "Warm and local", note: "Brick red, easy reading", theme: "classic", color: "#7c2d12", design: { fonts: "lora", accent: "#e07a1f", buttons: "rounded", radius: 8, animate: "rise" } },
  { id: "signage", label: "Bold signage", note: "Red and black, poster lettering", theme: "bold", color: "#b91c1c", design: { fonts: "bebas", accent: "#111827", buttons: "square", radius: 0, buttonHover: "grow", animate: "zoom" } },
];
