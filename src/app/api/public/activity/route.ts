import { NextResponse } from "next/server";

import { readPublicActivity } from "@/server/services/public-activity";

export const dynamic = "force-dynamic";

/**
 * Everdoer's running totals for public pages (thinkerholdings.com shows them):
 *
 *   GET → 200 { data: { callsAnswered, textsSent, jobsBooked, asOf } }
 *         503 { error } when the counts can't be read right now (the page hides them)
 *
 * Three totals across every business, counts only (services/public-activity.ts says what is in
 * them and what is left out). Nothing here is private, so any origin may read it and a browser
 * or CDN may keep it for five minutes. The counts themselves are cached for ten, so this costs
 * the database at most three count queries per instance per ten minutes, however often it's
 * asked: it needs no rate limit, which would itself be a database call.
 */

const HEADERS = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Methods": "GET, OPTIONS" };

export function OPTIONS(): NextResponse {
  return new NextResponse(null, { status: 204, headers: HEADERS });
}

export async function GET(): Promise<NextResponse> {
  const activity = await readPublicActivity();
  if (!activity) {
    return NextResponse.json({ error: "Activity counts are unavailable right now." }, { status: 503, headers: { ...HEADERS, "Cache-Control": "no-store" } });
  }
  return NextResponse.json({ data: activity }, { status: 200, headers: { ...HEADERS, "Cache-Control": "public, max-age=300" } });
}
