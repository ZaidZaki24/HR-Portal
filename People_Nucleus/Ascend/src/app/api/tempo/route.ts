import { NextResponse } from "next/server";
import { apiUser } from "@/lib/session";
import { getState } from "@/lib/store";
import { tempoView } from "@/lib/server/tempo";

/** GET /api/tempo — the catalogue, this learner's progress, recommendations and stats. */
export async function GET() {
  const user = await apiUser();
  if (!user) return NextResponse.json({ error: "Sign in to continue." }, { status: 401 });
  return NextResponse.json(await tempoView(user, await getState(user.id)));
}
