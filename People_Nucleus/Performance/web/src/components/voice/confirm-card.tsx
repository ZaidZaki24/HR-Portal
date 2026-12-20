"use client";

import { Check, X } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useId, useState, useTransition } from "react";

import {
  confirmVoiceCard,
  openVoiceCard,
  type VoiceCard,
} from "@/app/(app)/voice-actions";
import { ALEX_CARD, tell } from "@/lib/tour";
import { cn } from "@/lib/utils";

type State =
  | { phase: "loading" }
  | { phase: "ready"; card: VoiceCard; notice?: string }
  | { phase: "done"; card: VoiceCard; message: string }
  | { phase: "failed"; message: string; card?: VoiceCard }
  | { phase: "cancelled"; card?: VoiceCard };

/**
 * A change the voice assistant prepared (A-87, levels 3 and 4): what will be
 * saved, read from the database by the backend (never the model's words),
 * and one button. Nothing happens until the person taps it; a spoken "yes"
 * never does. Cancel, or "cancel" said aloud, closes it with nothing saved.
 */
export function ConfirmCard({
  proposal,
  cancelled,
  onCancel,
}: {
  proposal: string;
  cancelled?: boolean;
  onCancel: () => void;
}) {
  const router = useRouter();
  const id = useId();
  const [state, setState] = useState<State>({ phase: "loading" });
  const [saving, startSaving] = useTransition();

  useEffect(() => {
    let live = true;
    openVoiceCard(proposal).then((opened) => {
      if (!live) return;
      setState(
        opened.ok
          ? { phase: "ready", card: opened.card }
          : { phase: "failed", message: opened.message },
      );
      if (opened.ok) tell(ALEX_CARD, { phase: "ready" });
    });
    return () => {
      live = false;
    };
  }, [proposal]);

  const card = "card" in state ? state.card : undefined;
  const closed =
    cancelled || state.phase === "cancelled" || state.phase === "done";

  function confirm() {
    startSaving(async () => {
      const result = await confirmVoiceCard(proposal);
      if (result.ok && card) {
        setState({ phase: "done", card, message: result.message });
        tell(ALEX_CARD, { phase: "done" });
        router.refresh();
      } else if (result.again && card) {
        // Not known whether it saved: the button stays (a second tap is safe).
        setState({ phase: "ready", card, notice: result.message });
      } else {
        setState({ phase: "failed", message: result.message, card });
      }
    });
  }

  return (
    <div
      role="group"
      data-tour="alex-card"
      aria-label={card ? card.title : "A change to confirm"}
      className={cn(
        "border-primary/40 bg-card w-full rounded-2xl border p-3 text-sm shadow-[0_10px_24px_-14px_rgb(150_0_60/0.7)]",
        closed && "opacity-70",
      )}
    >
      {state.phase === "loading" ? (
        <p className="text-ink-2">Preparing the card…</p>
      ) : null}
      {/* The card's one live region: said once at each step, wherever the
          focus is (two regions would say "done" twice). */}
      <p role="status" className="sr-only">
        {cancelled || state.phase === "cancelled"
          ? "Cancelled. Nothing was saved."
          : state.phase === "done"
            ? state.message
            : state.phase === "ready"
              ? (state.notice ??
                `A card to confirm: ${state.card.title}. Nothing changes until you tap ${state.card.confirm_label}.`)
              : ""}
      </p>
      {card ? (
        <>
          <p className="flex flex-wrap items-center gap-2">
            <span className="bg-brand-tint text-brand-strong rounded-full px-2 py-0.5 text-[10px] font-bold">
              {card.level === 4 ? "Affects someone else" : "Your change"}
            </span>
            <span className="text-ink-2 text-[11px] font-semibold">
              Prepared by Alex · you decide
            </span>
          </p>
          <p className="mt-1.5 font-extrabold tracking-[-0.01em]" dir="auto">
            {card.title}
          </p>
          <dl className="mt-2 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-xs">
            {card.facts.map((fact) => (
              <div key={fact.label} className="contents">
                <dt className="text-ink-3">{fact.label}</dt>
                <dd className="font-semibold tabular-nums" dir="auto">
                  {fact.value}
                </dd>
              </div>
            ))}
          </dl>
          {card.note ? (
            <p className="text-ink-2 mt-2 text-xs">{card.note}</p>
          ) : null}
          {state.phase === "ready" && !cancelled ? (
            <p id={`${id}-what`} className="text-ink-2 mt-2 text-xs">
              Nothing changes until you tap{" "}
              <strong className="text-ink">{card.confirm_label}</strong>. It is
              saved as you, and the record shows it came from the voice
              assistant. This card works until {until(card.expires_at)}.
            </p>
          ) : null}
        </>
      ) : null}
      {state.phase === "done" ? (
        <p aria-hidden className="text-success mt-2 text-xs font-bold">
          {state.message}
        </p>
      ) : null}
      {state.phase === "ready" && state.notice ? (
        <p aria-hidden className="text-warning mt-2 text-xs font-semibold">
          {state.notice}
        </p>
      ) : null}
      {state.phase === "failed" ? (
        <p role="alert" className="text-danger mt-2 text-xs font-semibold">
          {state.message}
        </p>
      ) : null}
      {cancelled || state.phase === "cancelled" ? (
        <p aria-hidden className="text-ink-2 mt-2 text-xs font-semibold">
          Cancelled. Nothing was saved.
        </p>
      ) : null}
      {state.phase === "ready" && !cancelled ? (
        <div className="mt-3 flex gap-2">
          <button
            type="button"
            onClick={confirm}
            disabled={saving}
            aria-describedby={`${id}-what`}
            className="bg-primary hover:bg-primary-hover focus-visible:ring-ring/50 inline-flex h-11 flex-1 items-center justify-center gap-1.5 rounded-xl text-sm font-bold text-white outline-none focus-visible:ring-3 disabled:opacity-60 md:h-9"
          >
            <Check aria-hidden className="size-4" />
            {saving ? "Saving…" : state.card.confirm_label}
          </button>
          <button
            type="button"
            onClick={() => {
              setState({ phase: "cancelled", card: state.card });
              onCancel();
            }}
            disabled={saving}
            className="border-border-strong hover:bg-surface-2 focus-visible:ring-ring/50 inline-flex h-11 items-center justify-center gap-1.5 rounded-xl border px-3 text-sm font-semibold outline-none focus-visible:ring-3 md:h-9"
          >
            <X aria-hidden className="size-4" />
            Cancel
          </button>
        </div>
      ) : null}
    </div>
  );
}

/** The card's last minute, as a time of day on this device. */
function until(expiresAt: number): string {
  return new Date(expiresAt * 1000).toLocaleTimeString("en-GB", {
    hour: "2-digit",
    minute: "2-digit",
  });
}
