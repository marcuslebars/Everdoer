import type { NextResponse } from "next/server";

import { serveSite } from "@/server/services/dfy/site-serve";

/**
 * Any other address on a site (docs/site-builder.md → "Redirects and page not found"): an old
 * site's deep link, forwarded here as ?p=/the/path by the pages-host rewrite and the sites-edge
 * Worker. Answers with the owner's 301 redirect, their page-not-found page (404), or the neutral
 * 404. The folder name has a dot so no page can ever take it.
 */
export const dynamic = "force-dynamic";

interface RouteContext {
  params: { slug: string };
}

async function handle(request: Request, context: RouteContext): Promise<NextResponse> {
  const p = new URL(request.url).searchParams.get("p") ?? "";
  return serveSite(request, context.params.slug, { kind: "path", path: p.slice(0, 600) });
}

export const GET = handle;
export const HEAD = handle;
