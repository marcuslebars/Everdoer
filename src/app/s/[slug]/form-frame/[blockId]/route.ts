import { NextResponse } from "next/server";

import { serveSite } from "@/server/services/dfy/site-serve";
import { renderSiteNotFound } from "@/server/services/dfy/site-render";

/**
 * One of the owner's form blocks on its own (docs/site-builder.md → "Forms"). A business's own
 * domain shows its form blocks in an iframe from here, because the bot check (Turnstile) only
 * verifies on our hosts. Only a visible form block on a published site renders; anything else
 * is the neutral 404. Never indexed.
 */
export const dynamic = "force-dynamic";

interface RouteContext {
  params: { slug: string; blockId: string };
}

async function handle(request: Request, context: RouteContext): Promise<NextResponse> {
  const blockId = context.params.blockId ?? "";
  if (!/^[a-z0-9-]{3,40}$/.test(blockId)) {
    return new NextResponse(renderSiteNotFound(), { status: 404, headers: { "content-type": "text/html; charset=utf-8", "x-robots-tag": "noindex" } });
  }
  const res = await serveSite(request, context.params.slug, { kind: "form", blockId });
  res.headers.set("x-robots-tag", "noindex");
  return res;
}

export const GET = handle;
export const HEAD = handle;
