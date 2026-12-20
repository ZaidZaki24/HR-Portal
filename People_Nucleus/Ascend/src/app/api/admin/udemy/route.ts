import { NextResponse } from "next/server";
import { apiAdmin } from "@/lib/session";
import { searchUdemy, startUdemySync, udemyConfigured, udemyMissing, udemyStatus } from "@/lib/server/udemy";

export const dynamic = "force-dynamic";

/* The Udemy Business mirror, for administrators. Missing variables are
 * reported by name, never by value.
 *
 *   GET  /api/admin/udemy            how many courses are mirrored, when, and
 *                                    the progress of any pull under way
 *   GET  /api/admin/udemy?q=<skill>  the same, plus what a plan for that skill
 *                                    would get from the library
 *   POST /api/admin/udemy            pull the catalogue now (runs in the
 *                                    background, several minutes) */
export async function GET(request: Request) {
  const admin = await apiAdmin();
  if (!admin) {
    return NextResponse.json({ error: "Administrator access required." }, { status: 403 });
  }
  if (!udemyConfigured()) {
    return NextResponse.json({ configured: false, missing: udemyMissing() }, { status: 503 });
  }

  const status = await udemyStatus();
  const q = (new URL(request.url).searchParams.get("q") ?? "").trim().slice(0, 100);
  if (!q) return NextResponse.json({ configured: true, ...status });

  const courses = await searchUdemy(q, 10);
  return NextResponse.json({ configured: true, ...status, query: q, count: courses.length, courses });
}

export async function POST() {
  const admin = await apiAdmin();
  if (!admin) {
    return NextResponse.json({ error: "Administrator access required." }, { status: 403 });
  }
  if (!udemyConfigured()) {
    return NextResponse.json({ configured: false, missing: udemyMissing() }, { status: 503 });
  }
  return NextResponse.json({ configured: true, started: true, sync: { ...startUdemySync() } }, { status: 202 });
}
