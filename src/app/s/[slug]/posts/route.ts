import type { NextResponse } from "next/server";

import { serveSite } from "@/server/services/dfy/site-serve";

/**
 * A site's posts list (docs/site-builder.md → "Posts"): /s/<slug>/posts, /<slug>/posts on the
 * pages host and /posts on a business's own domain. A 404 until a post is published.
 */
export const dynamic = "force-dynamic";

interface RouteContext {
  params: { slug: string };
}

async function handle(request: Request, context: RouteContext): Promise<NextResponse> {
  return serveSite(request, context.params.slug, { kind: "page", path: "posts" });
}

export const GET = handle;
export const HEAD = handle;
