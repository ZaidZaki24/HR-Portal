"use client";
/**
 * The one place jobs are fetched.
 *
 * This exists because of a real bug. Three screens each called `useQuery` with
 * the key `["jobs"]`, but two of them returned the RAW backend payload
 * (`{ job_id, status: "OPEN" }`) while the jobs list mapped through `adaptJob`
 * (`{ id, status: "open" }`). React Query caches by key, not by queryFn, so
 * whichever screen loaded first decided the shape everyone else received.
 *
 * Visiting the dashboard and then the jobs list produced two failures from that
 * single cause: `key={j.id}` became null (React's "unique key prop" warning),
 * and `JobStatusBadge` crashed on `jobMap["OPEN"]` being undefined.
 *
 * One key, one queryFn, one shape — so it cannot happen again. Anything needing
 * jobs uses this hook.
 */
import { useQuery } from "@tanstack/react-query";
import { jobsApi, adaptJob } from "@/lib/api";
import type { Job } from "@/lib/types";

export const JOBS_QUERY_KEY = ["jobs"] as const;

export function useJobs() {
  return useQuery({
    queryKey: JOBS_QUERY_KEY,
    queryFn: async () => ((await jobsApi.list()) as any[]).map(adaptJob) as Job[],
  });
}

/** Jobs in the shape the invite/select dialogs want. */
export function useJobOptions() {
  const q = useJobs();
  return (q.data ?? []).map((j) => ({ job_id: j.id, title: j.title }));
}
