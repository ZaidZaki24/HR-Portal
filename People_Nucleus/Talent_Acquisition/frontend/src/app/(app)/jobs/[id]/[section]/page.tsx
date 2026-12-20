"use client";

/**
 * Old per-job section addresses (/jobs/<id>/candidates, /jd, /rubrics, …).
 * These pages showed demo jobs only, so every real job showed "404". Each one
 * now forwards to where that information really lives:
 *
 *   candidates  → the Candidate Pipeline board for the job
 *   anything else (JD, rubrics, offer, documents, analytics…) → the job page,
 *               which shows the real description, skills and competencies
 */
import * as React from "react";
import { useParams, useRouter } from "next/navigation";
import { Skeleton } from "@/components/ui/skeleton";

export default function JobSectionRedirect() {
  const { id, section } = useParams<{ id: string; section: string }>();
  const router = useRouter();
  React.useEffect(() => {
    const job = encodeURIComponent(id);
    router.replace(section === "candidates" ? `/pipeline?job=${job}` : `/jobs/${job}`);
  }, [id, section, router]);
  return <Skeleton className="h-40 w-full" aria-label="Opening the job" />;
}
