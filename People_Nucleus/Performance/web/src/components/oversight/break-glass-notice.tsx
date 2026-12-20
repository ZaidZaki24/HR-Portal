import { Eye } from "lucide-react";

import { BREAK_GLASS_NOTICE } from "@/lib/break-glass";

/**
 * Shown on someone's goals when the viewer sees them only through
 * break-glass access (plan 3C, A-22): they should know each view is logged.
 */
export function BreakGlassNotice() {
  return (
    <div
      className="glass border-l-brand mb-6 flex max-w-2xl items-start gap-3 rounded-2xl border border-l-4 px-4 py-3 text-sm"
      data-testid="break-glass-notice"
    >
      <Eye aria-hidden className="text-brand-strong mt-0.5 size-4 shrink-0" />
      <p>{BREAK_GLASS_NOTICE}</p>
    </div>
  );
}
