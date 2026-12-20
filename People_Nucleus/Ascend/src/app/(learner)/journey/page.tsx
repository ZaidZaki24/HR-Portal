import { redirect } from "next/navigation";

/**
 * The combined wizard is gone. It asked the candidate to choose which
 * competencies to be measured on, which made the measurement self-selected
 * and every gap downstream of it unreliable. Assessment now lives at
 * /assessments, scoped to the job role, and plan building at /plans.
 *
 * Kept as a redirect so bookmarks and older links still land somewhere.
 */
export default function JourneyPage() {
  redirect("/assessments");
}
