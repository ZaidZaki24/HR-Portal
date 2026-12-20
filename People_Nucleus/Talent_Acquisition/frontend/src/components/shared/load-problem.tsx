"use client";

/**
 * One way to say why a record didn't open, instead of a bare "404" or a
 * catch-all "not found":
 *
 *   not_found  the record doesn't exist (wrong link, deleted). Managers also
 *              get this for records outside their requisitions: the server
 *              answers 404 on purpose, so it never confirms the record exists.
 *   forbidden  the signed-in role can't open this kind of page.
 *   offline    the request never reached the server.
 *   other      the server failed; trying again may work.
 */
import * as React from "react";
import Link from "next/link";
import { AlertTriangle, Lock, RefreshCw, SearchX, WifiOff } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";

export type ProblemKind = "not_found" | "forbidden" | "offline" | "other";

/** api() throws "404: {...}"; fetch throws TypeError when offline. */
export function problemKind(err: unknown): ProblemKind {
  const msg = String((err as any)?.message || err || "");
  if (/^404\b/.test(msg)) return "not_found";
  if (/^403\b/.test(msg)) return "forbidden";
  if (err instanceof TypeError || /failed to fetch|network/i.test(msg)) return "offline";
  return "other";
}

const ICON = { not_found: SearchX, forbidden: Lock, offline: WifiOff, other: AlertTriangle } as const;

export function LoadProblem({
  error, what, notFoundText, back, onRetry,
}: {
  error: unknown;
  /** The thing that didn't open, lower case: "candidate", "assessment report". */
  what: string;
  /** Overrides the not-found explanation (for example, "not finished yet"). */
  notFoundText?: { title: string; body: string };
  back: { href: string; label: string };
  onRetry?: () => void;
}) {
  const kind = problemKind(error);
  const Icon = ICON[kind];
  const text = {
    not_found: notFoundText || {
      title: `This ${what} couldn't be found`,
      body: `The link may be out of date, or the ${what} was removed. If it belongs to a requisition you don't manage, you won't be able to open it.`,
    },
    forbidden: {
      title: "You don't have access to this page",
      body: `Your role can't open this ${what}. Ask an admin if you think you should have access.`,
    },
    offline: {
      title: "Couldn't reach Nucleus",
      body: "Check your connection, then try again.",
    },
    other: {
      title: `This ${what} couldn't be loaded`,
      body: "Something went wrong on our side. Try again in a moment. If it keeps happening, tell IT support.",
    },
  }[kind];
  return (
    <Card className="flex flex-col items-center gap-3 p-10 text-center sm:p-12" role="alert">
      <Icon className="h-9 w-9 text-amber-500" aria-hidden />
      <h2 className="text-lg font-semibold">{text.title}</h2>
      <p className="max-w-md text-sm text-muted-foreground">{text.body}</p>
      <div className="mt-1 flex flex-wrap justify-center gap-2">
        {onRetry && (kind === "offline" || kind === "other") && (
          <Button onClick={onRetry}><RefreshCw className="h-4 w-4" /> Try again</Button>
        )}
        <Button variant="outline" asChild><Link href={back.href}>{back.label}</Link></Button>
      </div>
    </Card>
  );
}
