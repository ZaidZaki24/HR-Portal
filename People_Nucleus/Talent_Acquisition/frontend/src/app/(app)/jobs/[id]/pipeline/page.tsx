"use client";

/**
 * Old address for a job's pipeline. This page used to edit stages for demo
 * jobs only, so every real job showed "404". Candidates move through the
 * hiring stages on the Candidate Pipeline board, so the address forwards there.
 */
import * as React from "react";
import { useParams, useRouter } from "next/navigation";
import { Skeleton } from "@/components/ui/skeleton";

export default function JobPipelineRedirect() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  React.useEffect(() => { router.replace(`/pipeline?job=${encodeURIComponent(id)}`); }, [id, router]);
  return <Skeleton className="h-40 w-full" aria-label="Opening the pipeline board" />;
}
