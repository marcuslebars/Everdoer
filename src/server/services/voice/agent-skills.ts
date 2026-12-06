/**
 * Give a hand-tuned Retell agent (a dedicated line like Marina's) Everdoer's phone skills
 * (docs/voice-evals.md → "Adding phone skills"): alert_owner (an emergency: text and email the
 * owner right now, once per call) and message_owner (a message to the owner while the caller
 * waits), and with `only` any other phone skill. Provisioned receptionists get these already;
 * dedicated lines are tuned in the Retell dashboard, so they need them added.
 *
 * The skills post to /api/retell/functions/skill, which finds the business from the dialled
 * number / agent id (resolveCallTenant), so they work on a dedicated line as they are.
 * planAddSkills() is PURE: the tools to add or refresh, and a short section appended to the
 * prompt (replaced, not repeated, on a rerun).
 */
import { CALLER_HISTORY_PROMPT } from "@/server/services/retell/caller-lookup";
import { skillTools } from "@/server/services/retell/receptionist-tools";

type Json = Record<string, unknown>;

export const DEFAULT_SKILLS = ["alert_owner", "message_owner"] as const;

export const SKILLS_SECTION_START = "## Emergencies, messages and returning callers (added by Everdoer)";
/** The section's first heading before returning callers were added: replaced in place on a rerun. */
const OLD_SECTION_STARTS = ["## Emergencies and messages (added by Everdoer)"];
const SKILLS_SECTION_END = "## (end of Everdoer section)";

/** The prompt section that tells the agent when to use the skills it has. PURE. */
export function skillsPromptSection(names: string[]): string {
  const lines = [SKILLS_SECTION_START];
  if (names.includes("alert_owner")) {
    lines.push(
      "- EMERGENCY (water coming in or a boat taking on water, flooding, a fire, a fuel or gas smell, anyone hurt, anything unsafe): say you're alerting the team right away and call alert_owner immediately with what's happening and where. Then confirm their callback number. If anyone is in danger, tell them to hang up and call 9-1-1 first.",
    );
  }
  if (names.includes("message_owner")) {
    lines.push(
      "- When a caller asks for the owner or a person, a transfer didn't connect, or they need something you can't handle: call message_owner with what they need (and their name), then tell them it's been sent.",
    );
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
}

/**
 * What to change on the LLM: each wanted skill as a tool (added, or refreshed when one by that
 * name is already there; every other tool kept as it is) and the prompt section. PURE; throws
 * on an unknown skill name.
 */
export function planAddSkills(llm: Json, input: { baseUrl: string; functionSecret: string; only?: string[] }): SkillsPlan {
  const all = skillTools({ baseUrl: input.baseUrl, functionSecret: input.functionSecret, marine: false });
  const wanted = input.only?.length ? input.only : [...DEFAULT_SKILLS];
  const known = new Set(all.map((t) => String(t.name)));
  const unknown = wanted.filter((n) => !known.has(n));
  if (unknown.length) throw new Error(`Unknown phone skill: ${unknown.join(", ")}. Known: ${[...known].join(", ")}.`);
  const tools = all.filter((t) => wanted.includes(String(t.name)));
  const current = Array.isArray(llm.general_tools) ? (llm.general_tools as Json[]) : [];
  const names = new Set(current.map((t) => String(t.name)));
  const added = tools.filter((t) => !names.has(String(t.name))).map((t) => String(t.name));
  const refreshed = tools.filter((t) => names.has(String(t.name))).map((t) => String(t.name));
  const byName = new Map(tools.map((t) => [String(t.name), t]));
  const general_tools = [...current.map((t) => byName.get(String(t.name)) ?? t), ...tools.filter((t) => added.includes(String(t.name)))];
  const prompt = typeof llm.general_prompt === "string" ? llm.general_prompt : "";
  const nextPrompt = withSkillsSection(prompt, skillsPromptSection(wanted));
  const llmPatch: Json = { general_tools };
  if (nextPrompt !== prompt) llmPatch.general_prompt = nextPrompt;
  return { llmPatch, agentPatch: {}, added, refreshed, promptChanged: nextPrompt !== prompt };
}
