import "server-only";
import { NextResponse } from "next/server";
import { timingSafeEqual } from "node:crypto";
import { apiUser } from "@/lib/session";
import { actorFor } from "./adapter";
import { LayerError, type Actor } from "./types";

/* ==================================================================== *
 * Shared plumbing for the layer's HTTP surfaces.
 *
 * A caller is either a signed-in person (their session; Jazzy acting for
 * them sends the same session with `x-acting-via: jazzy`) or a system with
 * a key from SKILLS_API_KEYS ("moxiv:key1,ats:key2"). Which one decides
 * access in the layer — the route never does (S-29).
 * ==================================================================== */

function systemKeys(): Map<string, string> {
  const out = new Map<string, string>();
  for (const pair of (process.env.SKILLS_API_KEYS ?? "").split(",")) {
    const [system, key] = pair.split(":").map((x) => x?.trim());
    if (system && key && key.length >= 16) out.set(key, system);
  }
  return out;
}

const same = (a: string, b: string) => {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
};

export async function callerFor(request: Request): Promise<Actor | null> {
  const auth = request.headers.get("authorization") ?? "";
  if (auth.toLowerCase().startsWith("bearer ")) {
    const token = auth.slice(7).trim();
    for (const [key, system] of systemKeys()) if (same(key, token)) return { kind: "system", system };
    return null;
  }
  const user = await apiUser();
  if (!user) return null;
  const via = request.headers.get("x-acting-via")?.trim().toLowerCase();
  return actorFor(user, via === "jazzy" ? "jazzy" : undefined);
}

/** Runs a handler and turns a layer rejection into its HTTP answer, naming the rule (S-53). */
export async function handle(fn: () => Promise<unknown>) {
  try {
    const result = await fn();
    return result instanceof Response ? result : NextResponse.json(result ?? { ok: true });
  } catch (error) {
    if (error instanceof LayerError) {
      return NextResponse.json({ error: error.message, rule: error.rule ?? null }, { status: error.status });
    }
    console.error("[skills]", error);
    return NextResponse.json({ error: error instanceof Error ? error.message : "Something went wrong." }, { status: 500 });
  }
}

export const deny = (status = 401) =>
  NextResponse.json({ error: status === 401 ? "Sign in, or send a system key." : "Not allowed." }, { status });

export async function body<T>(request: Request): Promise<T> {
  try {
    return (await request.json()) as T;
  } catch {
    throw new LayerError("The request body is not valid JSON.", 400);
  }
}

export const asOfParam = (url: URL) => {
  const raw = url.searchParams.get("asOf");
  if (!raw) return undefined;
  const d = new Date(raw);
  if (Number.isNaN(d.getTime())) throw new LayerError("asOf must be a date.", 400, "S-12");
  return d;
};
