import { NextResponse } from "next/server";
import { apiUser } from "@/lib/session";
import { getTempoTracks, toggleFavorite } from "@/lib/server/tempo";
import { badJson, readJson } from "@/lib/server/request";

/** POST /api/tempo/favorite { trackId } — save or unsave a title. */
export async function POST(request: Request) {
  const user = await apiUser();
  if (!user) return NextResponse.json({ error: "Sign in to continue." }, { status: 401 });
  const body = await readJson<{ trackId?: string }>(request);
  if (!body) return badJson();
  const { trackId } = body;
  if (!trackId) return NextResponse.json({ error: "No title given." }, { status: 400 });
  if (!(await getTempoTracks()).some((t) => t.id === trackId && !t.hidden)) {
    return NextResponse.json({ error: "No such title." }, { status: 404 });
  }
  return NextResponse.json({ favorite: await toggleFavorite(user.id, trackId) });
}
