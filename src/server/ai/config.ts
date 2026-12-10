/**
 * AI model selection (Task 6).
 *
 * Each AI surface reads its model from an env var so the owner can move a surface to a
 * smaller/cheaper model without a code change. Defaults are the CURRENT production
 * values (`claude-opus-5`) — changing the env changes the model on the next request.
 * If you switch a surface to a cheaper model, update the matching AI_PRICE_* rates in
 * ai/pricing.ts too, so the cost estimates stay honest.
 *
 * Opus 5 costs the same per token as the Opus 4.8 it replaced ($5/$25 per MTok), and
 * thinks by default — the surfaces that ask for JSON set `thinking: adaptive` anyway.
 */

const DEFAULT_MODEL = "claude-opus-5";
/** The AI front desk (customer texts, owner commands): fast and cheaper. Price it with AI_PRICE_SONNET_*. */
export const FRONT_DESK_DEFAULT_MODEL = "claude-sonnet-5-5";

export function getDraftsModel(): string {
  return process.env.AI_MODEL_DRAFTS?.trim() || DEFAULT_MODEL;
}

export function getWorkflowsModel(): string {
  return process.env.AI_MODEL_WORKFLOWS?.trim() || DEFAULT_MODEL;
}

/**
 * The in-app Help assistant (docs/help-assistant.md). Short, grounded answers over the help
 * articles — a smaller model is a good fit; if you move it, set AI_PRICE_* to match.
 */
export function getHelpModel(): string {
  return process.env.AI_MODEL_HELP?.trim() || DEFAULT_MODEL;
}

/**
 * Reading a receipt photo / PDF into an expense (docs/expenses.md). A short, structured
 * extraction — a smaller model works; if you move it, set AI_PRICE_* to match.
 */
export function getReceiptsModel(): string {
  return process.env.AI_MODEL_RECEIPTS?.trim() || DEFAULT_MODEL;
}

/**
 * The AI front desk's text conversations with customers (sms-agent/, docs/front-desk-ai.md).
 * A fast, cheaper model by default — replies must land within seconds. If you change it, set
 * AI_PRICE_* to match so the usage ledger stays honest.
 */
export function getSmsAgentModel(): string {
  return process.env.AI_MODEL_SMS_AGENT?.trim() || FRONT_DESK_DEFAULT_MODEL;
}

/**
 * The owner's text commands ("what's on tomorrow", "move Jones to Friday") — owner-channel/
 * agent.ts, docs/front-desk-ai.md "Owner by text". Same fast default as the SMS agent.
 */
export function getOwnerAgentModel(): string {
  return process.env.AI_MODEL_OWNER_AGENT?.trim() || FRONT_DESK_DEFAULT_MODEL;
}

/**
 * Reviewing each real AI call (docs/call-reviews.md): reads a transcript and grades it. The fast
 * front-desk model by default; if you change it, set AI_PRICE_* to match.
 */
export function getCallReviewsModel(): string {
  return process.env.AI_MODEL_CALL_REVIEWS?.trim() || FRONT_DESK_DEFAULT_MODEL;
}

/**
 * The live demo's preview build (docs/live-demo.md, "Preview builds"): reading a visitor's
 * website into their agent card. It runs for people who haven't bought anything, so it defaults
 * to the fast, cheaper front-desk model for both of its calls (the business's identity, and the
 * services catalog that paying setups read with the workflows model). If you change it, set
 * AI_PRICE_* to match.
 */
export function getPreviewModel(): string {
  return process.env.AI_MODEL_PREVIEW?.trim() || FRONT_DESK_DEFAULT_MODEL;
}

/**
 * The model that plays the CALLER in a preview's practice chats (demo-sessions/practice.ts).
 * A caller's lines are short and need no judgement, so a small model does: set
 * AI_MODEL_PREVIEW_CALLER to one. Default: the preview's own model.
 */
export function getPreviewCallerModel(): string {
  return process.env.AI_MODEL_PREVIEW_CALLER?.trim() || getPreviewModel();
}

/**
 * Whether the preview build lets the model think before it lists a site's services. Off by
 * default: a visitor is watching, and every price is checked against the page by code either
 * way. AI_PREVIEW_THINKING=1 turns it on (slower; try it if services are being missed, and
 * compare both with `npm run job:demo-build`).
 */
export function previewThinks(env: Record<string, string | undefined> = process.env): boolean {
  return env.AI_PREVIEW_THINKING?.trim() === "1";
}
