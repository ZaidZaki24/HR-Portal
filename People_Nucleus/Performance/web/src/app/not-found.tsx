import { SearchX } from "lucide-react";
import Link from "next/link";

import { EmptyState } from "@/components/states";
import { Button } from "@/components/ui/button";

/**
 * An address the app does not have. Rendered in the root layout, outside the
 * shell, so it carries its own way back.
 */
export default function NotFound() {
  return (
    <main className="flex flex-1 items-center justify-center px-4 py-16">
      <div className="w-full max-w-lg">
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
          There is no page at this address. Check the link, or start again from
          My performance.
        </EmptyState>
      </div>
    </main>
  );
}
