"use client";

// Old demo list of evaluations (built-in sample candidates, so its links led
// nowhere real). Each candidate's assessment is on their profile, reached from
// the Candidates list.
import { Forward } from "@/components/shared/forward";

export default function EvaluationListRedirect() {
  return <Forward to="/candidates" label="Opening candidates" />;
}
