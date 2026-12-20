"use client";

import { RotateCw, TriangleAlert } from "lucide-react";
import Link from "next/link";

import { EmptyState } from "@/components/states";
import { Button } from "@/components/ui/button";

/** Error state: what happened, that nothing was lost, and how to retry. */
export default function AppError({
  reset,
}: {
  error: Error;
  reset: () => void;
}) {
  return (
    <EmptyState
      role="alert"
      title="Something went wrong loading this page"
      heading="h1"
      icon={TriangleAlert}
      tone="danger"
      actions={
        <>
          <Button size="lg" onClick={reset}>
            <RotateCw aria-hidden />
            Try again
          </Button>
          <Button asChild size="lg" variant="outline">
            <Link href="/status">System status</Link>
          </Button>
        </>
      }
    >
      Nothing you entered was lost. Try again; if it keeps happening, check
      System status.
    </EmptyState>
  );
}
