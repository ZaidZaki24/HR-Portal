"use client";

import * as React from "react";
import { useRouter, usePathname } from "next/navigation";
import { Sidebar } from "./sidebar";
import { Topbar } from "./topbar";
import { MobileNav } from "./mobile-nav";
import { CommandPalette } from "./command-palette";
import { AlexAssistant } from "@/components/alex/alex-assistant";
import { AlexTour } from "@/components/alex/alex-tour";
import { getRole, peopleApi } from "@/lib/api";
import { useMyPermissions } from "@/lib/permissions";
import { toast } from "sonner";
import { isLineManager, isLifecyclePath, pathAllowedForRole, homeForRole } from "@/config/nav";
import { rememberPlace } from "@/lib/nav-context";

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
  // People & permissions: an admin can switch pages on or off per role or per
  // person. Until the answer arrives the role's own rules apply.
  const { data: perms, isLoading: permsLoading } = useMyPermissions();
  React.useEffect(() => {
    if (!role || permsLoading) return;
    if (!pathAllowedForRole(pathname, role, perms)) {
      // Say why, instead of silently landing somewhere unexpected.
      toast.message("That page isn't available to you, so you're on your home page.");
      const home = homeForRole(role);
      router.replace(pathAllowedForRole(home, role, perms) ? home : "/hub");
    }
  }, [role, pathname, router, perms, permsLoading]);

  // Which page was opened, for the admin's Logs (the API keeps one line per
  // person and page per half hour).
  React.useEffect(() => {
    if (role) peopleApi.pageOpen(pathname);
  }, [role, pathname]);

  // Remember the last page in each area, so the side menu's "Back to …" link
  // returns to it (with its filters) after a visit to the other area.
  React.useEffect(() => {
    const save = () => rememberPlace(isLifecyclePath(window.location.pathname) ? "lifecycle" : "hiring");
    save();
    window.addEventListener("nucleus:place", save);
    window.addEventListener("popstate", save);
    return () => { window.removeEventListener("nucleus:place", save); window.removeEventListener("popstate", save); };
  }, [pathname]);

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
