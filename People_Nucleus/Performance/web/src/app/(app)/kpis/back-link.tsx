import { ChevronLeft } from "lucide-react";
import Link from "next/link";

/** The way back to the list a page came from; the page change plays back. */
export function BackLink({ href, label }: { href: string; label: string }) {
  return (
    <Link
      href={href}
      transitionTypes={["nav-back"]}
      className="text-muted-foreground hover:text-foreground focus-visible:ring-ring/50 mb-3 -ml-1 inline-flex min-h-11 items-center gap-1 rounded-md px-1 text-sm outline-none focus-visible:ring-3 md:min-h-8"
    >
      <ChevronLeft aria-hidden className="size-4" />
      {label}
    </Link>
  );
}
