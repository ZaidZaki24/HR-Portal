"use client";

import { useEffect, useRef, useState } from "react";
import clsx from "clsx";
import { Timer } from "lucide-react";

/* ==================================================================== *
 * The countdown for one question.
 *
 * Counts down to a deadline (a wall-clock time, so a slow render never
 * gains or loses seconds), drains a thin bar, turns amber at a third left
 * and red in the last fifth, announces the last 30 seconds to screen
 * readers, and calls `onExpire` once at zero. The server holds the real
 * clock; this is the candidate's view of it.
 * ==================================================================== */

export function QuestionTimer({
  deadline,
  limit,
  stopped,
  onExpire,
}: {
  /** Epoch ms when time runs out. */
  deadline: number;
  /** Total seconds the question had, for the bar. */
  limit: number;
  /** Answered — freeze the display. */
  stopped: boolean;
  onExpire: () => void;
}) {
  const [now, setNow] = useState(() => Date.now());
  const fired = useRef(false);
  const announced = useRef(false);
  const [announce, setAnnounce] = useState("");

  useEffect(() => {
    fired.current = false;
    announced.current = false;
    setNow(Date.now());
  }, [deadline]);

  useEffect(() => {
    if (stopped) return;
    const id = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(id);
  }, [stopped, deadline]);

  const left = Math.max(0, (deadline - now) / 1000);

  useEffect(() => {
    if (stopped) return;
    if (left <= 30 && !announced.current && limit > 45) {
      announced.current = true;
      setAnnounce("30 seconds left on this question.");
    }
    if (left <= 0 && !fired.current) {
      fired.current = true;
      onExpire();
    }
  }, [left, stopped, limit, onExpire]);

  const pct = limit ? (left / limit) * 100 : 0;
  const tone = left <= limit * 0.2 ? "danger" : left <= limit / 3 ? "warning" : "brand";
  const mm = Math.floor(left / 60);
  const ss = String(Math.ceil(left % 60) === 60 ? 0 : Math.ceil(left % 60)).padStart(2, "0");

  return (
    <div className="flex items-center gap-3">
      <span
        className={clsx(
          "tnum flex items-center gap-1.5 rounded-pill px-3 py-1 text-support font-semibold",
          tone === "danger" ? "bg-danger-soft text-danger" : tone === "warning" ? "bg-warning-soft text-warning" : "bg-sunken text-fg",
          tone === "danger" && !stopped && "q-tick",
        )}
        aria-label={`Time left: ${mm} minutes ${ss} seconds`}
      >
        <Timer size={14} /> {mm}:{ss}
      </span>
      <span className="hidden h-1.5 w-28 overflow-hidden rounded-full bg-sunken sm:block" aria-hidden>
        <span
          className={clsx(
            "block h-full rounded-full transition-[width] duration-300 ease-linear",
            tone === "danger" ? "bg-danger" : tone === "warning" ? "bg-warning" : "bg-brand",
          )}
          style={{ width: `${pct}%` }}
        />
      </span>
      <span className="sr-only" aria-live="assertive">
        {announce}
      </span>
    </div>
  );
}
