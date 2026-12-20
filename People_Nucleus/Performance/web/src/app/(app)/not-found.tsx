import { SearchX } from "lucide-react";
import Link from "next/link";

import { EmptyState } from "@/components/states";
import { Button } from "@/components/ui/button";

/**
 * Not-found state inside the shell: a record that does not exist, or one the
 * API will not show this person (it answers 404 for both, so the browser
 * never learns which).
 */
export default function NotFound() {
  return (
    <EmptyState
      title="Page not found"
      heading="h1"
      icon={SearchX}
      tone="neutral"
      actions={
        <Button asChild size="lg">
          <Link href="/">Go to My performance</Link>
        </Button>
      }
    >
      The link may be old, or the item was removed or is not yours to see.
    </EmptyState>
  );
}
