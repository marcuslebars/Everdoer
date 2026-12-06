/**
 * Find-and-replace in a hand-tuned Retell agent's prompt (docs/voice-evals.md → "Editing a
 * prompt"): the main prompt, every state prompt and the opening line. Used to change one promise
 * everywhere it's made ("he'll call you within the hour" → "as soon as he can") without opening
 * the Retell dashboard. PURE; the job (jobs/retell-prompt-replace.ts) shows the changed lines,
 * then writes them to a new draft and publishes it (agent-feel.ts → applyCopy).
 */
type Json = Record<string, unknown>;

/** A callback-time promise: "within the hour", "within an hour", "in under an hour"… */
export const CALLBACK_PROMISE = /\b(?:within (?:the|an|one|1) hour|in (?:the next|under an|less than an) hour|within 60 minutes)\b/gi;

export interface PromptEdit {
  /** Where: "prompt", "state <name>" or "opening line". */
  where: string;
  before: string;
  after: string;
}

export interface PromptReplacePlan {
  llmPatch: Json;
  agentPatch: Json;
  edits: PromptEdit[];
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** A case-insensitive pattern for a literal phrase, or the given pattern (made global). PURE. */
export function findPattern(find: string | RegExp): RegExp {
  if (find instanceof RegExp) return new RegExp(find.source, find.flags.includes("g") ? find.flags : `${find.flags}g`);
  return new RegExp(escapeRegExp(find.trim()), "gi");
}

function editText(text: string, pattern: RegExp, replace: string, where: string, edits: PromptEdit[]): string {
  const lines = text.split("\n");
  const out = lines.map((line) => {
    const next = line.replace(pattern, replace);
    if (next !== line) edits.push({ where, before: line.trim(), after: next.trim() });
    return next;
  });
  return out.join("\n");
}

/** What to change: every match in the prompt, state prompts and opening line. PURE. */
export function planPromptReplace(llm: Json, input: { find: string | RegExp; replace: string }): PromptReplacePlan {
  const pattern = findPattern(input.find);
  if (pattern.source === "" || pattern.source === "(?:)") throw new Error("Say what to find.");
  const edits: PromptEdit[] = [];
  const llmPatch: Json = {};
  if (typeof llm.general_prompt === "string") {
    const next = editText(llm.general_prompt, pattern, input.replace, "prompt", edits);
    if (next !== llm.general_prompt) llmPatch.general_prompt = next;
  }
  if (Array.isArray(llm.states)) {
    let changed = false;
    const states = (llm.states as Json[]).map((s) => {
      if (typeof s.state_prompt !== "string") return s;
      const next = editText(s.state_prompt, pattern, input.replace, `state ${String(s.name ?? "?")}`, edits);
      if (next === s.state_prompt) return s;
      changed = true;
      return { ...s, state_prompt: next };
    });
    if (changed) llmPatch.states = states;
  }
  if (typeof llm.begin_message === "string") {
    const next = editText(llm.begin_message, pattern, input.replace, "opening line", edits);
    if (next !== llm.begin_message) llmPatch.begin_message = next;
  }
  return { llmPatch, agentPatch: {}, edits };
}
