"use client";

// Old demo interview page: every real interview showed "404". The real
// result for an interview (scores, transcript, integrity) is its report.
import { useParams } from "next/navigation";
import { Forward } from "@/components/shared/forward";

export default function InterviewRedirect() {
  const { id } = useParams<{ id: string }>();
  return <Forward to={`/evaluation/${encodeURIComponent(id)}`} label="Opening the interview report" />;
}
