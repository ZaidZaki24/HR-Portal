"use client";

import * as React from "react";
import { useRouter, usePathname } from "next/navigation";
import { Sidebar } from "./sidebar";
import { Topbar } from "./topbar";
import { MobileNav } from "./mobile-nav";
import { CommandPalette } from "./command-palette";
import { AlexAssistant } from "@/components/alex/alex-assistant";
import { AlexTour } from "@/components/alex/alex-tour";
import { getRole } from "@/lib/api";
import { isLineManager, pathAllowedForRole, homeForRole } from "@/config/nav";

export function AppShell({ children }: { children: React.ReactNode }) {
  const router = useRouter();
  const pathname = usePathname();
  const [collapsed, setCollapsed] = React.useState(false);
  const [cmdOpen, setCmdOpen] = React.useState(false);
  const [mobileNav, setMobileNav] = React.useState(false);

  // Access guard: a line manager who lands on an HR-only page (by typing a URL
  // or a stale link) is sent back to their dashboard. HR sees everything.
  const [role, setRole] = React.useState<string | null>(null);
  // The role decides which frame to draw, so draw nothing until it is read —
  // otherwise a manager sees the HR sidebar flash before their workspace.
  const [ready, setReady] = React.useState(false);
  React.useEffect(() => { setRole(getRole()); setReady(true); }, [pathname]);
  const manager = isLineManager(role);
  React.useEffect(() => {
    if (role && !pathAllowedForRole(pathname, role)) router.replace(homeForRole(role));
  }, [role, pathname, router]);

  React.useEffect(() => {
    const saved = localStorage.getItem("moxiv:sidebar-collapsed");
    if (saved) setCollapsed(saved === "1");
  }, []);

  const toggleCollapse = () => {
    setCollapsed((c) => {
      localStorage.setItem("moxiv:sidebar-collapsed", !c ? "1" : "0");
      return !c;
    });
  };

  React.useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setCmdOpen((o) => !o);
      }
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "j" && !isLineManager(getRole())) {
        e.preventDefault();
        router.push("/jobs/new");
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [router]);

  // Alex is there for every role. Managers get their own short tour of their
  // four tabs (the HR tour raises a live demo requisition and walks HR-only
  // pages).
  const alex = role && (
    <>
      <AlexAssistant />
      <AlexTour manager={manager} />
    </>
  );

  if (!ready) return null;

  // One frame for every role. Line managers and HODs get the same sidebar and
  // top bar as HR; the sidebar, palette and top bar trim themselves to the
  // pages a manager may open.
  return (
    <div className="relative flex min-h-screen w-full bg-background">
      {/* Moving brand aurora — the three JazzWorld colours drifting behind every
          screen, so the branding is felt everywhere. */}
      <div aria-hidden className="brand-aurora"><i className="a1" /><i className="a2" /><i className="a3" /></div>
      {/* JazzWorld brand strip, as on the slide template */}
      <div aria-hidden className="bg-jazz-gradient fixed inset-x-0 top-0 z-50 h-[5px]" />
      <Sidebar collapsed={collapsed} onToggle={toggleCollapse} />
      <div className="relative z-10 flex min-w-0 flex-1 flex-col">
        <Topbar onOpenCommand={() => setCmdOpen(true)} onOpenMobileNav={() => setMobileNav(true)} />
        <main className="flex-1">
          <div className="mx-auto w-full max-w-[1600px] px-4 py-6 md:px-8 md:py-8">{children}</div>
        </main>
      </div>
      <MobileNav open={mobileNav} onOpenChange={setMobileNav} />
      <CommandPalette open={cmdOpen} onOpenChange={setCmdOpen} />
      {alex}
    </div>
  );
}
