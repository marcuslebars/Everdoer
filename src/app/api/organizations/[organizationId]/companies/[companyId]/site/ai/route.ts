import { NextResponse } from "next/server";
import { z } from "zod";

import { AI_BLOCK_TYPES, AI_FIELD_KINDS, AI_LIMITS, AI_TEXT_ACTIONS } from "@/lib/site-ai";
import { blockTemplate } from "@/lib/site-blocks";
import { isAIConfigured } from "@/server/ai/claude";
import { rewriteSiteText, writeSiteBlock, writeSitePost } from "@/server/ai/site-writer";
import { siteRoute } from "@/server/api/site-route";
import { parseSiteBlocks } from "@/server/services/dfy/site-blocks";
import { parsePosts } from "@/server/services/dfy/site-posts";
import { copywriterFacts, parseSiteContent } from "@/server/services/dfy/site-content";
import { enforceRateLimit } from "@/server/services/rate-limit";
import { recordAiUsageSafe } from "@/server/services/usage";

export const dynamic = "force-dynamic";

interface RouteContext {
  params: { organizationId: string; companyId: string };
}

const bodySchema = z.discriminatedUnion("mode", [
  z.object({
    mode: z.literal("text"),
    action: z.enum(AI_TEXT_ACTIONS),
    kind: z.enum(AI_FIELD_KINDS),
    text: z.string().max(AI_LIMITS.text).default(""),
    prompt: z.string().max(AI_LIMITS.prompt).default(""),
  }),
  z.object({ mode: z.literal("block"), type: z.enum(AI_BLOCK_TYPES), prompt: z.string().max(AI_LIMITS.prompt).default("") }),
  z.object({ mode: z.literal("post"), prompt: z.string().max(AI_LIMITS.prompt).default("") }),
]);

/**
 * The builder's AI writing help (docs/site-builder.md → "AI writing help"): rewrite a piece of
 * text, draft a block from a sentence, or draft a post from a topic. Nothing is saved: the builder puts the answer in the
 * draft, and saving re-checks it like anything the owner typed. Owners/admins only, rate-limited
 * per company, metered like every AI call.
 */
export async function POST(request: Request, context: RouteContext): Promise<NextResponse> {
  const { organizationId, companyId } = context.params;
  return siteRoute(
    organizationId,
    companyId,
    async ({ ctx }) => {
      if (!isAIConfigured()) return NextResponse.json({ error: "Writing help isn't available right now." }, { status: 503 });
      const parsed = bodySchema.safeParse(await request.json().catch(() => ({})));
      if (!parsed.success) return NextResponse.json({ error: "That request didn't make sense." }, { status: 400 });
      const body = parsed.data;
      if (body.mode === "text" && !body.text.trim() && !body.prompt.trim()) return NextResponse.json({ error: "Type something first, or say what to write." }, { status: 400 });
      const limited = await enforceRateLimit(request, { scope: "site_ai_write", limit: AI_LIMITS.perHour, windowSeconds: 3600, keyParts: [companyId], logContext: { organizationId, companyId } });
      if (limited) return limited;

      const { data, error } = await ctx.supabase.from("company_sites").select("content").eq("organization_id", organizationId).eq("company_id", companyId).maybeSingle();
      if (error) throw error;
      const content = data ? parseSiteContent((data as { content: unknown }).content) : null;
      if (!content) return NextResponse.json({ error: "This company doesn't have a page yet." }, { status: 404 });
      const facts = copywriterFacts(content.facts, content.mode, content.copyNote);

      try {
        if (body.mode === "text") {
          const result = await rewriteSiteText({ action: body.action, kind: body.kind, text: body.text, prompt: body.prompt, facts });
          await recordAiUsageSafe({ organizationId, companyId, model: result.usage.model, responseId: result.usage.responseId, usage: result.usage.usage });
          return NextResponse.json({ data: { text: result.value.slice(0, AI_LIMITS.text) } });
        }
        if (body.mode === "post") {
          const post = await writeSitePost({ prompt: body.prompt, facts });
          await recordAiUsageSafe({ organizationId, companyId, model: post.usage.model, responseId: post.usage.responseId, usage: post.usage.usage });
          // Cleaned like a saved post (limits, control characters).
          const [clean] = parsePosts([{ title: post.value.title, excerpt: post.value.excerpt, body: post.value.body }]);
          if (!clean) return NextResponse.json({ error: "The writer's draft didn't come out right. Try again with a few more words." }, { status: 422 });
          return NextResponse.json({ data: { title: clean.title, excerpt: clean.excerpt, body: clean.body } });
        }
        const result = await writeSiteBlock({ type: body.type, prompt: body.prompt, facts });
        await recordAiUsageSafe({ organizationId, companyId, model: result.usage.model, responseId: result.usage.responseId, usage: result.usage.usage });
        const v = result.value as Record<string, unknown>;
        const fields: Record<string, unknown> =
          body.type === "cta"
            ? { heading: v.heading, text: v.text, button: { label: v.buttonLabel || "Get a quote", href: "#quote" } }
            : body.type === "marquee"
              ? { items: (Array.isArray(v.items) ? v.items : []).map((text) => ({ text })) }
              : v;
        // Cleaned exactly like a saved block; the builder gives it its own id.
        const [block] = (parseSiteBlocks([{ ...blockTemplate(body.type, "ai-draft"), ...fields }]) ?? []).filter((b) => b.type !== "section");
        if (!block) return NextResponse.json({ error: "The writer's draft didn't fit that block. Try again with a few more words." }, { status: 422 });
        const { id: _id, ...rest } = block;
        return NextResponse.json({ data: { block: rest } });
      } catch (err) {
        console.error("[site-ai] write failed:", err instanceof Error ? err.message : err);
        return NextResponse.json({ error: "The writer couldn't help just now. Try again in a moment." }, { status: 502 });
      }
    },
    { manage: true },
  );
}
