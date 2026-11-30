import type { NextResponse } from "next/server";

import { serveSite } from "@/server/services/dfy/site-serve";

/**
 * One published post (/s/<slug>/posts/<post>), or the posts' RSS feed (/posts/feed.xml)
 * (docs/site-builder.md → "Posts"). Also on the pages host and a business's own domain.
 */
export const dynamic = "force-dynamic";

interface RouteContext {
  params: { slug: string; post: string };
}

async function handle(request: Request, context: RouteContext): Promise<NextResponse> {
  const { slug, post } = context.params;
  return serveSite(request, slug, post === "feed.xml" ? { kind: "feed" } : { kind: "page", path: `posts/${post}` });
}

export const GET = handle;
export const HEAD = handle;
