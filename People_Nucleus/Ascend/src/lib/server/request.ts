import { NextResponse } from "next/server";

/**
 * The request's JSON body, or null when it is missing or is not a JSON
 * object — so a malformed request gets a 400 rather than a crash.
 */
export async function readJson<T>(request: Request): Promise<T | null> {
  try {
    const body: unknown = await request.json();
    return body !== null && typeof body === "object" ? (body as T) : null;
  } catch {
    return null;
  }
}

export const badJson = () =>
  NextResponse.json({ error: "The request body must be a JSON object." }, { status: 400 });
