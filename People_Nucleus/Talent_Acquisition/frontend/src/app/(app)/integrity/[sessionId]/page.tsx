"use client";

// Old demo integrity page: every real interview showed "404". Integrity
// findings are part of the interview's report.
import { useParams } from "next/navigation";
import { Forward } from "@/components/shared/forward";

export default function IntegrityRedirect() {
  const { sessionId } = useParams<{ sessionId: string }>();
  return <Forward to={`/evaluation/${encodeURIComponent(sessionId)}`} label="Opening the interview report" />;
}
