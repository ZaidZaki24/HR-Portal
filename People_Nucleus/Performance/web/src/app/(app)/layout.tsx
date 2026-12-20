import Link from "next/link";
import { Suspense, ViewTransition } from "react";

import {
  CommandPalette,
  CommandPaletteButton,
} from "@/components/app-shell/command-palette";
import {
  CurrentPlace,
  MobileNav,
  Sidebar,
} from "@/components/app-shell/main-nav";
import { NotificationsBell } from "@/components/app-shell/notifications-bell";
import { PageTransition } from "@/components/app-shell/page-transition";
import { PersonSwitcher } from "@/components/app-shell/person-switcher";
import { ThemeToggle } from "@/components/app-shell/theme-toggle";
import { JwDisc } from "@/components/brand/brand";
import { EntryStage } from "@/components/entry/entry-stage";
import { AuroraTint } from "@/components/visuals/aurora-tint";
import { TourGuide } from "@/components/tour/tour-guide";
import { VoiceLauncher } from "@/components/voice/voice-launcher";
import { PersonAvatar } from "@/components/people/person-avatar";
import { apiClient } from "@/lib/api/server";
import { navFor } from "@/lib/nav";
import { getSession } from "@/lib/session";

/**
 * The signed-in shell (A-79): the charcoal sidebar on desktop, a top bar
 * with search, theme, notifications and who you are, and a bottom tab bar on
 * phones. Who the person is and what they may do always comes from the
 * backend. Before sign-in, the brand stage.
 */
export default async function AppLayout({ children }: LayoutProps<"/">) {
  const session = await getSession();

  if (session.state !== "signed-in") {
    return (
      <EntryStage
        state={session.state}
        people={session.state === "choose-person" ? session.devPeople : []}
      />
    );
  }

  const { me, devPeople } = session;
  const items = navFor(me, devPeople !== null);
  const api = await apiClient();
  const [{ data: notifications }, { data: voice }] = await Promise.all([
    api.GET("/api/v1/notifications", { params: { query: { limit: 1 } } }),
    api.GET("/api/v1/voice/status"),
  ]);

  return (
    <div className="flex min-h-full flex-1 flex-col md:grid md:grid-cols-[15.5rem_minmax(0,1fr)]">
      {/* First stop for keyboard users: past the sidebar to the screen. */}
      <a
        href="#main"
        className="bg-card text-foreground focus-visible:ring-ring/50 shadow-panel sr-only z-50 rounded-lg border px-4 py-3 text-sm font-semibold outline-none focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus-visible:ring-3"
      >
        Skip to content
      </a>
      <Sidebar
        items={items}
        footer={
          <>
            <Link
              href="/status"
              className="focus-visible:ring-sidebar-ring rounded-sm underline-offset-4 outline-none hover:text-white hover:underline focus-visible:ring-2"
            >
              System status
            </Link>
          </>
        }
      />
      {/* Fades up as the sign-in stage dissolves (A-102); a layout, so it
          stays put on every later page change. */}
      <ViewTransition enter="shell-in" default="none">
        <div className="flex min-w-0 flex-1 flex-col">
          <header
            className="border-border/60 sticky top-0 z-30 border-b bg-[color-mix(in_oklab,var(--background)_62%,transparent)] backdrop-blur-2xl backdrop-saturate-150"
            style={{ viewTransitionName: "app-topbar" }}
          >
            <div
              aria-hidden
              className="h-[3px] w-full md:hidden"
              style={{ backgroundImage: "var(--brand-gradient)" }}
            />
            <div className="flex h-16 items-center gap-2 px-4 md:gap-3 md:px-8">
              <Link
                href="/"
                className="focus-visible:ring-ring/50 -ml-1.5 flex size-11 shrink-0 items-center justify-center rounded-full outline-none focus-visible:ring-3 md:hidden"
              >
                <JwDisc size={32} />
                <span className="sr-only">JazzWorld Nucleus</span>
              </Link>
              <span className="hidden min-w-0 md:block">
                <CurrentPlace items={items} />
              </span>
              <div className="ml-auto flex min-w-0 items-center gap-1.5 md:gap-2">
                <CommandPaletteButton />
                <ThemeToggle className="hidden sm:inline-flex" />
                <NotificationsBell unread={notifications?.unread_count ?? 0} />
                {devPeople ? (
                  <PersonSwitcher people={devPeople} current={me.person_ref} />
                ) : (
                  <span className="flex min-w-0 items-center gap-2 text-sm">
                    <PersonAvatar name={me.display_name} tone="you" />
                    <span className="truncate" dir="auto">
                      {me.display_name}
                    </span>
                  </span>
                )}
              </div>
            </div>
          </header>
          <main
            id="main"
            tabIndex={-1}
            className="mx-auto w-full max-w-6xl flex-1 scroll-mt-20 px-4 pt-6 pb-[calc(13rem+env(safe-area-inset-bottom))] outline-none md:px-8 md:pt-8 md:pb-14"
          >
            <PageTransition>{children}</PageTransition>
          </main>
        </div>
      </ViewTransition>
      <AuroraTint />
      <MobileNav items={items} />
      <CommandPalette items={items} devPeople={devPeople} me={me.person_ref} />
      <Suspense fallback={null}>
        <VoiceLauncher
          enabled={voice?.enabled ?? false}
          speech={voice?.speech ?? false}
          personRef={me.person_ref}
        />
      </Suspense>
      {devPeople ? <TourGuide personRef={me.person_ref} /> : null}
    </div>
  );
}
