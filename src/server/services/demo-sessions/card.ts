/**
 * The agent card (docs/live-demo.md, "Preview builds"): what a preview build says about a
 * visitor's business, and the rows it is sent to their page as. Everything here is PURE.
 *
 * Every fact on the card is either read from the visitor's own website and then found there
 * again by code (a name, a place, a price beside its service), or is a rule of the product.
 * The rules (what the assistant does on her own, what she checks first, what she never does)
 * are worded from the receptionist prompt itself (retell/provision.ts → buildReceptionistPrompt):
 * src/test/demo-card.test.ts holds each line to the prompt line that backs it, so the card
 * can't promise something the receptionist isn't told to do.
 */
import { z } from "zod";

import { DEFAULT_VOICE_NAME } from "@/server/agent/profile";
import type { BusinessFacts } from "@/server/ai/business-reader";
import type { CatalogDraft } from "@/server/ai/catalog-parser";
import type { CrawlResult } from "@/server/services/dfy/crawl";
import { isSameService, normalizePageText, priceStatedNearService, serviceTokens } from "@/server/services/dfy/enrich";
import { getPack, packReceptionistNotes } from "@/server/services/packs";
import { buildReceptionistPrompt, receptionistBeginMessage, type ReceptionistContext } from "@/server/services/retell/provision";

import { DEMO_EVENT_MAX_PAYLOAD_BYTES, DEMO_RECORD_MAX_ITEMS, DEMO_RECORD_MAX_PARTS, type DemoBuildSection, type DemoEventPayload } from "./events";

export const CARD_MAX_SERVICES = 40;

// ── Small formatters ─────────────────────────────────────────────────────────

/** Half a character (a surrogate without its pair): text the database refuses to store. */
const HALF_CHARACTER = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g;
/** Control characters (a NUL above all, which the database also refuses). */
// eslint-disable-next-line no-control-regex
const CONTROL_CHARACTER = /[\u0000-\u001F\u007F]/g;

/**
 * One line, trimmed, at most `max` characters (cut at a word, with "…"). Every piece of text a
 * card takes from outside passes through here, so it also makes the text storable: it never
 * cuts a character in half, half a character that arrives that way (a page can write one as
 * `&#55357;`) is replaced, and control characters become spaces.
 */
export function clip(value: string | null | undefined, max: number): string {
  const text = (value ?? "").replace(HALF_CHARACTER, "\uFFFD").replace(CONTROL_CHARACTER, " ").replace(/\s+/g, " ").trim();
  if (text.length <= max) return text;
  let cut = text.slice(0, max - 1);
  if (/[\uD800-\uDBFF]$/.test(cut)) cut = cut.slice(0, -1);
  const atWord = cut.replace(/\s+\S*$/, "");
  return `${(atWord.length >= max / 2 ? atWord : cut).trimEnd()}…`;
}

/** The first `max` characters of text that is already clean, never ending on half a character. */
export function cutWhole(text: string, max: number): string {
  if (text.length <= max) return text;
  const cut = text.slice(0, max);
  return /[\uD800-\uDBFF]$/.test(cut) ? cut.slice(0, -1) : cut;
}

/** The host without "www.", lower-case: what "the same website" means. */
export function siteKeyOf(url: string | URL): string {
  const host = (typeof url === "string" ? new URL(url) : url).hostname.toLowerCase();
  return host.replace(/^www\./, "");
}

/** A page's path as the visitor would recognise it ("/pricing"; "/" for the home page). Never a query string. */
export function pagePath(url: string): string {
  try {
    const parsed = new URL(url);
    let path = parsed.pathname.replace(/\/+$/, "") || "/";
    try {
      path = decodeURIComponent(path);
    } catch {
      /* keep it encoded */
    }
    return clip(path, 100);
  } catch {
    return "/";
  }
}

/** "$250", "$1,200", "$249.99"; "per unit" when the site prices it by size or count. */
export function priceLabel(cents: number, pricingType: string): string {
  const dollars = Math.floor(cents / 100);
  const rest = cents % 100;
  const amount = `$${dollars.toLocaleString("en-US")}${rest === 0 ? "" : `.${String(rest).padStart(2, "0")}`}`;
  return pricingType === "flat" ? amount : `${amount} per unit`;
}

/** "+17055550142" → "(705) 555-0142". Anything else is returned as it is. */
export function displayPhone(e164: string): string {
  const match = /^\+1(\d{3})(\d{3})(\d{4})$/.exec(e164);
  return match ? `(${match[1]}) ${match[2]}-${match[3]}` : e164;
}

function plural(count: number, one: string, many: string = `${one}s`): string {
  return `${count} ${count === 1 ? one : many}`;
}

// ── The card ─────────────────────────────────────────────────────────────────

const cardServiceSchema = z
  .object({
    name: z.string().min(1).max(140),
    /** Only when the site states this amount beside this service. */
    priceCents: z.number().int().positive().nullable(),
    pricingType: z.string().max(40),
    /** How the price is shown ("$250"), or null when the site states none. */
    price: z.string().max(60).nullable(),
    /** The page the price was read from ("/services"), or null. */
    from: z.string().max(120).nullable(),
  })
  .strict();

const lines = (max: number) => z.array(z.string().min(1).max(200)).max(max);

/** The card as it is stored (demo_builds.card) and read back for a reused build. */
export const agentCardSchema = z
  .object({
    version: z.literal(1),
    /** The website that was read ("northshoresnow.ca"). */
    site: z.string().min(3).max(120),
    /** The business name as their site writes it; the site's address when it doesn't. */
    name: z.string().min(1).max(120),
    nameFromSite: z.boolean(),
    trade: z.object({ id: z.string().max(60).nullable(), label: z.string().max(60).nullable(), words: z.string().max(80).nullable() }).strict(),
    area: z.string().max(140).nullable(),
    phone: z.string().max(40).nullable(),
    hours: z.string().max(140).nullable(),
    /** The site's own description of itself (its meta description), or null. */
    about: z.string().max(240).nullable(),
    /** The pages that were read, as paths. */
    pages: z.array(z.string().max(120)).max(12),
    services: z.array(cardServiceSchema).max(40),
    /** What the assistant does on her own, what she checks with the owner first, what she never does. */
    does: lines(8),
    asks: lines(8),
    never: lines(8),
    /** Up to two things the owner would be asked to confirm. */
    questions: lines(4),
    /** Her first words on a call. */
    greeting: z.string().min(1).max(400),
  })
  .strict();

export type CardService = z.infer<typeof cardServiceSchema>;
export type AgentCard = z.infer<typeof agentCardSchema>;

/** The words a site uses (as serviceTokens makes them), their five-letter stems, and its text. */
export interface SiteWords {
  words: Set<string>;
  stems: Set<string>;
  text: string;
}

export function siteWords(pages: Array<{ text: string }>): SiteWords {
  const words = new Set<string>();
  const stems = new Set<string>();
  for (const page of pages) {
    for (const word of serviceTokens(page.text)) {
      words.add(word);
      if (word.length >= 5) stems.add(word.slice(0, 5));
    }
  }
  return { words, stems, text: normalizePageText(pages.map((page) => page.text).join("\n")) };
}

/**
 * Is this service named in the site's own words? At least ⌈60%⌉ of the name's words must be on
 * the site: the same word, or the same five-letter stem ("install" / "installation"), which is
 * the rule the price check uses. A name made of other words is the model's, not the site's.
 * (A name with no such words at all, one not written in Latin letters, must be on the site
 * exactly as it is.)
 */
export function serviceWordsOnSite(site: SiteWords, name: string): boolean {
  const tokens = [...new Set(serviceTokens(name))];
  if (tokens.length === 0) {
    const exact = normalizePageText(name);
    return exact.length >= 2 && site.text.includes(exact);
  }
  const present = tokens.filter((token) => site.words.has(token) || (token.length >= 5 && site.stems.has(token.slice(0, 5)))).length;
  return present >= Math.max(1, Math.ceil(tokens.length * 0.6));
}

/**
 * The services for the card: the parser's drafts, deduplicated; a service is kept only when the
 * site names it in its own words, and it carries a price ONLY when a single page of the site
 * states that amount beside it (the same check enrichment uses), with the page it was read from.
 */
export function cardServices(drafts: CatalogDraft[], pages: Array<{ url: string; text: string }>): CardService[] {
  const out: CardService[] = [];
  const kept: string[] = []; // the names as drafted (a clipped name is for showing, not comparing)
  const site = siteWords(pages);
  for (const draft of drafts) {
    const name = clip(draft.name, 120);
    if (!name || !serviceWordsOnSite(site, draft.name) || kept.some((existing) => isSameService(existing, draft.name))) continue;
    kept.push(draft.name);
    let priceCents: number | null = null;
    let from: string | null = null;
    if (typeof draft.baseCents === "number" && draft.baseCents > 0) {
      const page = pages.find((p) => priceStatedNearService(p.text, draft.name, draft.baseCents ?? 0));
      if (page) {
        priceCents = draft.baseCents;
        from = pagePath(page.url);
      }
    }
    out.push({ name, priceCents, pricingType: draft.pricingType, price: priceCents === null ? null : priceLabel(priceCents, draft.pricingType), from });
    if (out.length >= CARD_MAX_SERVICES) break;
  }
  return out;
}

/**
 * What the assistant does on her own, checks first, and never does. Product rules, worded for
 * an owner; the counts come from the card. Each line is backed by a line of the receptionist
 * prompt (see the test named at the top of this file).
 */
export function planRules(services: CardService[], assistant: string = DEFAULT_VOICE_NAME): Pick<AgentCard, "does" | "asks" | "never"> {
  const priced = services.filter((s) => s.price !== null).length;
  const unpriced = services.length - priced;

  const does: string[] = [];
  if (priced > 0) does.push(`Quotes the ${plural(priced, "price")} your site states, and texts the caller the quote`);
  does.push("Books visits into the times you open, and texts a link to pay the deposit");
  does.push("Takes every caller's name, number and what they need");
  does.push("Texts you right away when a caller asks for you, or it's an emergency");

  const asks: string[] = [];
  if (unpriced > 0) {
    asks.push(
      priced > 0
        ? `Checks with you before quoting the ${plural(unpriced, "service")} your site lists without a price`
        : `Checks with you before quoting: your site lists ${plural(unpriced, "service")} and no prices`,
    );
  }
  asks.push("Checks with you when a caller wants something off your list, a time you haven't opened, or a better price");

  const never = [
    "Never makes up a price or a time",
    "Never takes card details on the phone",
    `Never pretends to be a person: ${assistant} says she's an automated assistant`,
  ];
  return { does, asks, never };
}

/** Up to two things the owner would be asked to confirm, from what the site left unsaid. */
export function planQuestions(card: Pick<AgentCard, "services" | "hours" | "area">, assistant: string = DEFAULT_VOICE_NAME): string[] {
  const questions: string[] = [];
  const unpriced = card.services.filter((s) => s.price === null).map((s) => s.name);
  if (card.services.length === 0) {
    questions.push("We couldn't find a list of services on your site. What do you offer, and what do you charge?");
  } else if (unpriced.length > 0) {
    const named = unpriced.slice(0, 2).map((name) => clip(name, 40));
    const more = unpriced.length - named.length;
    const list = more > 0 ? `${named.join(", ")} and ${more} more` : named.join(" or ");
    questions.push(clip(`Your site gives no price for ${list}. What should ${assistant} quote?`, 140));
  }
  if (!card.hours) questions.push(`Your site doesn't state your hours. When can ${assistant} book visits?`);
  if (!card.area) questions.push("Your site doesn't say where you work. Which towns do you serve?");
  return questions.slice(0, 2);
}

export interface CardInput {
  /** The address the build read (after redirects). */
  homepageUrl: string;
  crawl: Pick<CrawlResult, "pages" | "hoursText" | "phones" | "description">;
  business: BusinessFacts;
  drafts: CatalogDraft[];
}

/** Assemble the card from what the build found. */
export function buildAgentCard(input: CardInput, assistant: string = DEFAULT_VOICE_NAME): AgentCard {
  const site = siteKeyOf(input.homepageUrl);
  const pack = input.business.tradeId ? getPack(input.business.tradeId) : null;
  // Text that is nothing once cleaned is no fact at all.
  const stated = clip(input.business.name, 80);
  const name = stated || site;
  const services = cardServices(input.drafts, input.crawl.pages);
  const hours = clip(input.crawl.hoursText, 120) || null;
  const area = clip(input.business.serviceArea, 120) || null;
  const partial = { services, hours, area };
  return {
    version: 1,
    site,
    name,
    nameFromSite: Boolean(stated),
    trade: { id: pack?.id ?? null, label: pack?.name ?? null, words: clip(input.business.tradeWords, 60) || null },
    area,
    phone: input.crawl.phones[0] ? displayPhone(input.crawl.phones[0]) : null,
    hours,
    about: clip(input.crawl.description, 200) || null,
    pages: [...new Set(input.crawl.pages.map((page) => pagePath(page.url)))].slice(0, 12),
    services,
    ...planRules(services, assistant),
    questions: planQuestions(partial, assistant),
    greeting: receptionistBeginMessage(name),
  };
}

// ── The receptionist the card describes ──────────────────────────────────────

/** What buildReceptionistPrompt is given for this business: the same shape a real setup passes. */
export function cardPromptContext(card: AgentCard): ReceptionistContext {
  return {
    companyName: card.name,
    services: card.services.map((service) => (service.price ? `${service.name} — ${service.price}` : service.name)),
    hoursText: card.hours,
    serviceArea: card.area,
    bookingUrl: null,
    transferNumber: null,
    tools: "price_list",
    persona: null,
  };
}

/** The receptionist prompt for this business, with its trade's pack notes when the trade is known. */
export function cardPrompt(card: AgentCard): string {
  const pack = card.trade.id ? getPack(card.trade.id) : null;
  return buildReceptionistPrompt(cardPromptContext(card), pack ? packReceptionistNotes(pack) : null);
}

// ── The rows the page receives ───────────────────────────────────────────────

export type RecordItem = DemoEventPayload<"build.record">["items"][number];
export type RecordPayload = DemoEventPayload<"build.record">;

/** A row. A value or a note that is empty once cleaned is left off (an empty one is not a valid row). */
function item(label: string, value?: string | null, note?: string | null): RecordItem {
  const out: RecordItem = { label: clip(label, 140) || "—" };
  const beside = clip(value, 120);
  const small = clip(note, 140);
  if (beside) out.value = beside;
  if (small) out.note = small;
  return out;
}

/**
 * Split rows into events that fit: at most DEMO_RECORD_MAX_ITEMS rows each, and comfortably
 * under the payload limit whatever the rows hold. A card's lists always fit in
 * DEMO_RECORD_MAX_PARTS events (src/test/demo-card.test.ts builds the worst case).
 */
export function chunkRecord(section: DemoBuildSection, items: RecordItem[], maxBytes: number = DEMO_EVENT_MAX_PAYLOAD_BYTES - 300): RecordPayload[] {
  const groups: RecordItem[][] = [];
  let current: RecordItem[] = [];
  let bytes = 0;
  for (const row of items) {
    const size = new TextEncoder().encode(JSON.stringify(row)).length + 1;
    if (current.length > 0 && (current.length >= DEMO_RECORD_MAX_ITEMS || bytes + size > maxBytes)) {
      groups.push(current);
      current = [];
      bytes = 0;
    }
    current.push(row);
    bytes += size;
  }
  if (current.length > 0) groups.push(current);
  if (groups.length <= 1) return groups.map((group) => ({ section, items: group }));
  return groups.slice(0, DEMO_RECORD_MAX_PARTS).map((group, index, all) => ({ section, part: index + 1, parts: all.length, items: group }));
}

/** The "business" rows: only what was found. */
export function businessRecord(card: AgentCard): RecordPayload[] {
  const rows: RecordItem[] = [item("Business", card.name, card.nameFromSite ? null : "your site doesn't state a business name")];
  const what = card.trade.words ?? card.trade.label;
  if (what) rows.push(item("What you do", what));
  if (card.area) rows.push(item("Where you work", card.area));
  if (card.phone) rows.push(item("Phone", card.phone));
  if (card.hours) rows.push(item("Hours", card.hours));
  return chunkRecord("business", rows);
}

/** Where a price was read, for the row's small print ("/" is the home page). */
function priceSource(path: string | null): string {
  return !path || path === "/" ? "from your home page" : `from your ${path} page`;
}

/** The "services" rows: each service, its price when the site states one, and where it was read. */
export function servicesRecord(card: AgentCard): RecordPayload[] {
  return chunkRecord(
    "services",
    card.services.map((service) => item(service.name, service.price, service.price ? priceSource(service.from) : "no price on your site")),
  );
}

/** The hand-off rows: what she does, what she checks first, what she never does, what you'd confirm. */
export function rulesRecords(card: AgentCard): RecordPayload[] {
  const section = (name: DemoBuildSection, lines: string[]): RecordPayload[] => (lines.length > 0 ? chunkRecord(name, lines.map((text) => item(text))) : []);
  return [...section("does", card.does), ...section("asks", card.asks), ...section("never", card.never), ...section("questions", card.questions)];
}

/** Every row of the card, in the order a build sends them. */
export function cardRecords(card: AgentCard): RecordPayload[] {
  return [...businessRecord(card), ...servicesRecord(card), ...rulesRecords(card)];
}

/** The closing `build.card` event: the headline facts. */
export function cardSummary(card: AgentCard, reused: boolean = false, practice: number = 0): DemoEventPayload<"build.card"> {
  const what = card.trade.words ?? card.trade.label;
  return {
    name: clip(card.name, 120),
    site: clip(card.site, 120),
    ...(what ? { trade: clip(what, 60) } : {}),
    services: card.services.length,
    priced: card.services.filter((service) => service.price !== null).length,
    pages: Math.min(card.pages.length, 20),
    greeting: clip(card.greeting, 300),
    ...(reused ? { reused: true } : {}),
    ...(practice > 0 ? { practice } : {}),
  };
}

/** A stored card read back (a reused build): null unless it is one this code wrote. */
export function parseStoredCard(value: unknown): AgentCard | null {
  const parsed = agentCardSchema.safeParse(value);
  return parsed.success ? parsed.data : null;
}
