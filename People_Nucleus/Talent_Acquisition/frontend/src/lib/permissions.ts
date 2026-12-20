"use client";
/**
 * What the signed-in person may use (People & permissions, set by an admin in
 * the Admin Console). The API enforces it on every call; this only shapes the
 * menu and the page guard so nobody is shown a page that would refuse them.
 */
import { useQuery } from "@tanstack/react-query";
import { peopleApi, getRole, type MyPermissions } from "@/lib/api";

export function useMyPermissions() {
  return useQuery({
    // Keyed by role so signing in as someone else never reuses the last answer.
    queryKey: ["me-permissions", typeof window !== "undefined" ? getRole() : null],
    queryFn: () => peopleApi.myPermissions(),
    staleTime: 30_000,
    refetchOnWindowFocus: true,
    retry: 1,
  });
}

/** true / false when a feature decides this page; null when none does (the
 *  role's own rules apply). Longest matching page wins (/marketplace/talent
 *  before /marketplace). */
export function pageAllowed(path: string, perms?: MyPermissions | null): boolean | null {
  if (!perms) return null;
  if (perms.all) return true;
  let best: boolean | null = null;
  let len = -1;
  for (const [page, ok] of Object.entries(perms.pages || {})) {
    if ((path === page || path.startsWith(page + "/")) && page.length > len) {
      best = ok;
      len = page.length;
    }
  }
  return best;
}
