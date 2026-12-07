/**
 * Give a hand-tuned Retell agent (a dedicated line like Marina's) Everdoer's phone skills
 * (docs/voice-evals.md → "Adding phone skills"): by default alert_owner (an emergency: text and
 * email the owner right now, once per call), message_owner (a message to the owner while the
 * caller waits), ask_owner + check_owner_reply (text the owner a caller's question and relay the
 * answer while they hold) and text_caller (text the booking page, website, address or hours);
 * with `only` any phone skills; with `transferTo` a warm transfer to that number.
 * Provisioned receptionists get these already; dedicated lines are tuned in the Retell
 * dashboard, so they need them added.
 *
 * The skills post to /api/retell/functions/skill, which finds the business from the dialled
 * number / agent id (resolveCallTenant), so they work on a dedicated line as they are.
 * planAddSkills() is PURE: the tools to add or refresh, and a short section appended to the
 * prompt (replaced, not repeated, on a rerun).
 */
import { CALLER_HISTORY_PROMPT } from "@/server/services/retell/caller-lookup";
import { transferableNumber } from "@/server/services/retell/provision";
import { skillTools, transferTool } from "@/server/services/retell/receptionist-tools";

type Json = Record<string, unknown>;

export const DEFAULT_SKILLS = ["alert_owner", "message_owner", "ask_owner", "check_owner_reply", "text_caller", "my_visits", "visit_times", "move_visit", "cancel_visit"] as const;

export const SKILLS_SECTION_START = "## Phone skills and returning callers (added by Everdoer)";
/** The section's earlier headings: replaced in place on a rerun. */
const OLD_SECTION_STARTS = ["## Emergencies, messages and returning callers (added by Everdoer)", "## Emergencies and messages (added by Everdoer)"];
const SKILLS_SECTION_END = "## (end of Everdoer section)";

/** The prompt section that tells the agent when to use the skills it has. PURE. */
export function skillsPromptSection(names: string[]): string {
  const lines = [SKILLS_SECTION_START];
  if (names.includes("alert_owner")) {
    lines.push(
      "- EMERGENCY (water coming in or a boat taking on water, flooding, a fire, a fuel or gas smell, anyone hurt, anything unsafe): say you're alerting the team right away and call alert_owner immediately with what's happening and where. Then confirm their callback number. If anyone is in danger, tell them to hang up and call 9-1-1 first.",
    );
  }
  if (names.includes("transfer_call")) {
    lines.push(
      "- When a caller asks for the owner or a person, or has an emergency and wants to talk to someone now: tell them you're trying to reach the owner and call transfer_call. If it doesn't connect, say so kindly and take a message.",
    );
  }
  if (names.includes("message_owner")) {
    lines.push(
      "- When a caller asks for the owner or a person, a transfer didn't connect, or they need something you can't handle: call message_owner with what they need (and their name), then tell them it's been sent.",
    );
  }
  if (names.includes("ask_owner")) {
    lines.push(
      "- When the caller asks something only the owner can answer (can they fit me in Saturday, do they do this kind of job, can they do better on the price): say you'll check with the owner (it takes a few seconds) and call ask_owner right away in the same turn, with the question and the key details; don't wait for them to agree to hold. If the owner answers, tell the caller in your own words, without adding to it. If there's no reply yet, keep helping and then call check_owner_reply once; if there's still nothing, tell them the owner has their question and number and will get back to them. Never guess what the owner would say.",
    );
  }
  if (names.includes("move_visit") || names.includes("cancel_visit")) {
    lines.push(
      "- When a caller wants to move or cancel a visit they have booked: call my_visits to see it. To move it, call visit_times, offer two or three times, and call move_visit with the one they pick (never book a new visit instead). To cancel, offer to move it first; cancel only once they clearly confirm, with cancel_visit. If it can't be changed (too close to the visit), say why and take a message.",
    );
  }
  if (names.includes("text_caller")) {
    lines.push("- When the caller asks you to text them the booking page, website, address or hours (or a link is easier than spelling it out): call text_caller. Never read out or make up a link.");
  }
  // What the business knows about this caller (filled in when the call comes in).
  lines.push(...CALLER_HISTORY_PROMPT.split("\n").map((l, i) => (i === 0 ? `- ${l}` : `  ${l}`)));
  lines.push(SKILLS_SECTION_END);
  return lines.join("\n");
}

/** The prompt with the Everdoer section added, or replaced if it's already there. PURE. */
export function withSkillsSection(prompt: string, section: string): string {
  const start = [SKILLS_SECTION_START, ...OLD_SECTION_STARTS].map((h) => prompt.indexOf(h)).find((i) => i !== -1) ?? -1;
  if (start === -1) return `${prompt.trimEnd()}\n\n${section}\n`;
  const endAt = prompt.indexOf(SKILLS_SECTION_END, start);
  const end = endAt === -1 ? prompt.length : endAt + SKILLS_SECTION_END.length;
  return `${prompt.slice(0, start)}${section}${prompt.slice(end)}`;
}

export interface SkillsPlan {
  llmPatch: Json;
  agentPatch: Json;
  added: string[];
  refreshed: string[];
  promptChanged: boolean;
  /** The Everdoer skills the agent will have (what the prompt section covers). */
  skills: string[];
}

/**
 * What to change on the LLM: each wanted skill as a tool (added, or refreshed when one by that
 * name is already there; every other tool kept as it is), a warm transfer when `transferTo` is
 * given, and the prompt section, which covers every Everdoer skill the agent ends up with (so a
 * rerun with fewer skills doesn't drop the lines for ones added before). PURE; throws on an
 * unknown skill name or an invalid transfer number.
 */
export function planAddSkills(llm: Json, input: { baseUrl: string; functionSecret: string; only?: string[]; transferTo?: string | null }): SkillsPlan {
  const all = skillTools({ baseUrl: input.baseUrl, functionSecret: input.functionSecret, marine: false });
  const wanted = input.only?.length ? input.only : [...DEFAULT_SKILLS];
  const known = new Set(all.map((t) => String(t.name)));
  const unknown = wanted.filter((n) => !known.has(n));
  if (unknown.length) throw new Error(`Unknown phone skill: ${unknown.join(", ")}. Known: ${[...known].join(", ")}.`);
  const tools = all.filter((t) => wanted.includes(String(t.name)));
  if (input.transferTo != null) {
    const number = transferableNumber(input.transferTo);
    if (!number) throw new Error(`Transfer number must be E.164, like +17055550100 (got "${input.transferTo}").`);
    tools.push(transferTool(number));
  }
  const current = Array.isArray(llm.general_tools) ? (llm.general_tools as Json[]) : [];
  const names = new Set(current.map((t) => String(t.name)));
  const added = tools.filter((t) => !names.has(String(t.name))).map((t) => String(t.name));
  const refreshed = tools.filter((t) => names.has(String(t.name))).map((t) => String(t.name));
  const byName = new Map(tools.map((t) => [String(t.name), t]));
  const general_tools = [...current.map((t) => byName.get(String(t.name)) ?? t), ...tools.filter((t) => added.includes(String(t.name)))];
  const covered = new Set([...known, "transfer_call"]);
  const skills = general_tools.map((t) => String(t.name)).filter((n) => covered.has(n));
  const prompt = typeof llm.general_prompt === "string" ? llm.general_prompt : "";
  const nextPrompt = withSkillsSection(prompt, skillsPromptSection(skills));
  const llmPatch: Json = { general_tools };
  if (nextPrompt !== prompt) llmPatch.general_prompt = nextPrompt;
  return { llmPatch, agentPatch: {}, added, refreshed, promptChanged: nextPrompt !== prompt, skills };
}
