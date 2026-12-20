"use client";

/**
 * Forwards an old address to where the information really lives. Used by
 * pages that once showed built-in demo records (so every real id showed
 * "404"). Keeps the query string.
 */
import * as React from "react";
import { useRouter } from "next/navigation";
import { Skeleton } from "@/components/ui/skeleton";

export function Forward({ to, label }: { to: string; label: string }) {
  const router = useRouter();
  React.useEffect(() => { router.replace(to); }, [to, router]);
  return <Skeleton className="h-40 w-full" aria-label={label} />;
}
