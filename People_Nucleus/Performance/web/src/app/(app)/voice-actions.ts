"use server";

import { createHash } from "node:crypto";

import { apiClient, apiRequest } from "@/lib/api/server";
import { cardMayCall } from "@/lib/voice/card-paths";
import type { components } from "@/lib/api/schema";

export type VoiceSession = components["schemas"]["VoiceSessionOut"];
export type VoiceTurn = components["schemas"]["TurnOut"];
export type VoiceMessage = components["schemas"]["TurnMessage"];

/**
 * The voice dock opens (A-86): the backend mints a short-lived token naming
 * the signed-in person and, if ElevenLabs is set up, a conversation token
 * for the browser's voice session. Null when the assistant is off or not
 * set up; the dock then says so.
 */
export async function startVoiceSession(): Promise<
  { ok: true; session: VoiceSession } | { ok: false; message: string }
> {
  const api = await apiClient();
  const { data, error } = await api.POST("/api/v1/voice/sessions");
  if (data) return { ok: true, session: data };
  const detail =
    error && typeof error === "object" && "detail" in error
      ? String((error as { detail?: unknown }).detail ?? "")
      : "";
  return {
    ok: false,
    message: detail || "The voice assistant is not available just now.",
  };
}

/**
 * One turn in text: the same brain, the same checks, no audio. On a refusal
 * (asked too fast, signed out) the backend's own words come back to show.
 * The voice session's token lets the brain see what earlier turns read
 * (VR-1); without it each turn sees only the words.
 */
export async function voiceTurn(
  messages: VoiceMessage[],
  planYear?: number,
  session?: string,
): Promise<{ ok: true; turn: VoiceTurn } | { ok: false; message: string }> {
  const api = await apiClient();
  const { data, error } = await api.POST("/api/v1/voice/turn", {
    body: {
      messages: messages.slice(-24),
      plan_year: planYear ?? null,
      session: session ?? null,
    },
  });
  if (data) return { ok: true, turn: data };
  return {
    ok: false,
    message: problemText(error, "I could not answer just now. Try again."),
  };
}

/**
 * The panel closed: the session's live transcript is deleted now (A-109).
 * A failure changes nothing for the person: the transcript also goes when
 * the next session opens, and when this one expires.
 */
export async function endVoiceSession(session: string): Promise<void> {
  try {
    const api = await apiClient();
    await api.POST("/api/v1/voice/sessions/end", { body: { session } });
  } catch {
    // Best effort; see above.
  }
}

export type VoiceCard = components["schemas"]["CardOut"];

/** A card the assistant prepared, as the backend reads it now. */
export async function openVoiceCard(
  proposal: string,
): Promise<{ ok: true; card: VoiceCard } | { ok: false; message: string }> {
  const api = await apiClient();
  const { data, error } = await api.POST("/api/v1/voice/proposals/open", {
    body: { proposal },
  });
  if (data) return { ok: true, card: data };
  return {
    ok: false,
    message: problemText(error, "This card is no longer valid."),
  };
}

/**
 * The person's tap on Confirm (A-87). The card is checked again by the
 * backend, then its existing endpoint is called as the person, with an
 * Idempotency-Key and X-Perf-Channel: voice (the audit entry says so). That
 * endpoint checks access and the workflow itself.
 */
export async function confirmVoiceCard(
  proposal: string,
): Promise<{ ok: boolean; message: string; again?: boolean }> {
  const opened = await openVoiceCard(proposal);
  if (!opened.ok) return opened;
  const { request, confirm_label } = opened.card;
  // Only the portal's own endpoints for the changes a card may make (A-87,
  // A-115) are ever on a card.
  if (!cardMayCall(request.method, request.path)) {
    return { ok: false, message: "This card cannot be confirmed." };
  }
  // One card, one change: the key comes from the card itself, so a second tap,
  // a retry or the same card confirmed in another tab replays the first answer
  // instead of saving twice (T-14). A failed attempt stores nothing, so trying
  // again after an error still works.
  const key = `voice-card-${createHash("sha256").update(proposal).digest("hex").slice(0, 40)}`;
  // No answer, or the server failed: it may or may not have saved. The same
  // key makes a second tap safe, so the card offers it again (VH-8).
  const unsure = {
    ok: false,
    again: true,
    message:
      "I couldn't tell whether that was saved. Tap it again: it won't be saved twice.",
  };
  let result: Awaited<ReturnType<typeof apiRequest>>;
  try {
    result = await apiRequest(
      request.method,
      request.path,
      request.body,
      { "Idempotency-Key": key, "X-Perf-Channel": "voice" },
      CONFIRM_TIMEOUT_MS,
    );
  } catch {
    return unsure;
  }
  if (result.ok && isToneReview(result.data)) {
    // Feedback: the tone check had suggestions, so nothing was sent (A-66).
    return {
      ok: false,
      message:
        "The Feedback Agent suggested changes, so nothing was sent. Open the feedback form, or ask Alex again.",
    };
  }
  if (result.ok) return { ok: true, message: `${confirm_label}: done.` };
  if (result.status >= 500) return unsure;
  return {
    ok: false,
    message: problemText(
      result.data,
      "That could not be saved. Nothing changed.",
    ),
  };
}

const CONFIRM_TIMEOUT_MS = 15_000;

function isToneReview(data: unknown): boolean {
  return Boolean(data && typeof data === "object" && "findings" in data);
}

function problemText(error: unknown, fallback: string): string {
  if (error && typeof error === "object" && "detail" in error) {
    const detail = (error as { detail?: unknown }).detail;
    if (typeof detail === "string" && detail) return detail;
  }
  return fallback;
}
