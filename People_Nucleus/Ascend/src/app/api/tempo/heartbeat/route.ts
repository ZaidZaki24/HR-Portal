import { NextResponse } from "next/server";
import { apiUser } from "@/lib/session";
import { creditListening, savePosition } from "@/lib/server/tempo";
import { badJson, readJson } from "@/lib/server/request";

/**
 * POST /api/tempo/heartbeat — the player reports real listening.
 *   { trackId, activeSeconds, position }   credits listening (see creditListening)
 *   { trackId, position, pause: true }     only remembers where playback stopped
 */
export async function POST(request: Request) {
  const user = await apiUser();
  if (!user) return NextResponse.json({ error: "Sign in to continue." }, { status: 401 });
  const body = await readJson<{ trackId?: string; activeSeconds?: number; position?: number; pause?: boolean }>(request);
  if (!body) return badJson();
  if (!body.trackId) return NextResponse.json({ error: "No title given." }, { status: 400 });
  try {
    if (body.pause) {
      await savePosition(user.id, body.trackId, Number(body.position) || 0);
      return NextResponse.json({ ok: true });
    }
    return NextResponse.json(
      await creditListening(user.id, {
        trackId: body.trackId,
        activeSeconds: Number(body.activeSeconds) || 0,
        position: Number(body.position) || 0,
      }),
    );
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "Not recorded." }, { status: 400 });
  }
}
