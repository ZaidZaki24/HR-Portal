"use client";

import * as React from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Sheet, SheetContent } from "@/components/ui/sheet";
import { navSectionsForRole, otherArea } from "@/config/nav";
import { lastPlace } from "@/lib/nav-context";
import { getRole } from "@/lib/api";
import { useMyPermissions } from "@/lib/permissions";
import { cn } from "@/lib/utils";
import { Logo } from "./logo";
import { Badge } from "@/components/ui/badge";

export function MobileNav({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  const pathname = usePathname();
  const [role, setRole] = React.useState<string | null>(null);
  React.useEffect(() => { setRole(getRole()); }, [open]);
  const { data: perms } = useMyPermissions();
  const sections = navSectionsForRole(role, pathname, perms);
  // The way to the other area (hiring <-> Employee Lifecycle), so the menu never strands anyone.
  const other = role ? otherArea(role, pathname, perms) : null;
  const [otherHref, setOtherHref] = React.useState("/dashboard");
  React.useEffect(() => { if (other) setOtherHref(lastPlace(other.area, other.fallback)); }, [open, other?.area]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent side="left" className="w-72 bg-sidebar p-0 text-sidebar-foreground">
        <div className="flex h-16 items-center border-b border-sidebar-border px-4">
          <Logo onDark />
        </div>
        <nav className="space-y-5 overflow-y-auto p-4">
          {other && (
            <Link href={otherHref} onClick={() => onOpenChange(false)}
              className="flex items-center gap-3 rounded-lg border border-white/15 bg-white/[0.06] px-3 py-2 text-sm font-semibold text-white hover:bg-white/[0.12]">
              {other.area === "hiring" ? "← " : ""}{other.label}{other.area === "lifecycle" ? " →" : ""}
            </Link>
          )}
          {sections.map((section, si) => (
            <div key={si} className="space-y-1">
              {section.title && (
                <p className="px-3 pb-1 text-[11px] font-semibold uppercase tracking-wider text-sidebar-foreground/55">
                  {section.title}
                </p>
              )}
              {section.items.map((item) => {
                const active = pathname === item.href || pathname.startsWith(item.href + "/");
                const Icon = item.icon;
                return (
                  <Link
                    key={item.href}
                    href={item.href}
                    onClick={() => onOpenChange(false)}
                    className={cn(
                      "flex items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium transition-colors",
                      active ? "bg-sidebar-accent text-white" : "text-sidebar-foreground hover:bg-sidebar-accent/60 hover:text-white",
                    )}
                  >
                    <Icon className="h-[18px] w-[18px]" />
                    <span className="flex-1">{item.label}</span>
                    {item.badge && <Badge variant="muted" className="text-[10px]">{item.badge}</Badge>}
                  </Link>
                );
              })}
            </div>
          ))}
        </nav>
      </SheetContent>
    </Sheet>
  );
}
