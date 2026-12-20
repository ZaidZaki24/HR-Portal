"use client";

// Old demo page (invented figures). The live hiring figures are on the HR
// dashboard, so this address forwards there.
import { Forward } from "@/components/shared/forward";

export default function DemoPageRemoved() {
  return <Forward to="/dashboard" label="Opening the dashboard" />;
}
