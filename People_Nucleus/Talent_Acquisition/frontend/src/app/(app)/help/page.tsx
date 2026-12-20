"use client";

// The Help Center was removed for every role. An old link or bookmark to /help
// lands on the Nucleus home page instead of a missing page.
import { Forward } from "@/components/shared/forward";

export default function HelpRemoved() {
  return <Forward to="/hub" label="Opening the Nucleus home" />;
}
