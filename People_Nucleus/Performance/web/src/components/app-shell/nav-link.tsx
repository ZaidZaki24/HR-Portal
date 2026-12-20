"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import type { ComponentProps } from "react";

import { transitionTypes, type NavVia } from "@/lib/transitions";

/**
 * A link whose page change shows which way it goes (A-102): forward into a
 * record, back up, or across to a neighbouring destination
 * (`lib/transitions.ts`).
 */
export function NavLink({
  via = "content",
  href,
  ...props
}: Omit<ComponentProps<typeof Link>, "href" | "transitionTypes"> & {
  href: string;
  via?: NavVia;
}) {
  const pathname = usePathname();
  return (
    <Link
      href={href}
      transitionTypes={transitionTypes(pathname, href, via)}
      {...props}
    />
  );
}

/** `router.push` with the same direction, for a row that opens a record. */
export function useNavigate() {
  const router = useRouter();
  const pathname = usePathname();
  return (href: string, via: NavVia = "content") =>
    router.push(href, {
      transitionTypes: transitionTypes(pathname, href, via),
    });
}
