/**
 * The builder's AI writing help (docs/site-builder.md → "AI writing help"): what it can do, shared
 * by the screen and the server route.
 */
export const AI_TEXT_ACTIONS = ["improve", "shorter", "longer", "friendlier", "professional", "fix", "write"] as const;
export type AiTextAction = (typeof AI_TEXT_ACTIONS)[number];
export const AI_TEXT_ACTION_LABELS: Record<Exclude<AiTextAction, "write">, string> = {
  improve: "Make it better",
  shorter: "Shorter",
  longer: "Longer",
  friendlier: "Friendlier",
  professional: "More professional",
  fix: "Fix spelling and grammar",
};

/** What kind of text a field holds, so the writer keeps to its length and shape. */
export const AI_FIELD_KINDS = ["heading", "paragraph", "line", "answer", "button"] as const;
export type AiFieldKind = (typeof AI_FIELD_KINDS)[number];

/** Blocks the writer can draft whole. (Never reviews, numbers or prices: it would have to invent them.) */
export const AI_BLOCK_TYPES = ["text", "features", "accordion", "cta", "marquee"] as const;
export type AiBlockType = (typeof AI_BLOCK_TYPES)[number];
export const AI_BLOCK_LABELS: Record<AiBlockType, string> = {
  text: "Text",
  features: "Features",
  accordion: "Questions (accordion)",
  cta: "Call to action",
  marquee: "Scrolling text",
};

export const AI_LIMITS = { text: 4000, prompt: 500, perHour: 40 } as const;
