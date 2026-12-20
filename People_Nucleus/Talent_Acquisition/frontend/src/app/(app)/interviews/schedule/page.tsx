"use client";

// Old demo scheduling page (it said "invitation sent" without sending
// anything). Interviews are scheduled on the MS Teams Interview page.
import { Forward } from "@/components/shared/forward";

export default function ScheduleInterviewRedirect() {
  return <Forward to="/teams-interviews" label="Opening Teams interview scheduling" />;
}
