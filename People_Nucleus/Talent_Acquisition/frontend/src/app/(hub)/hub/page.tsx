"use client";
/**
 * The Nucleus home — a calm landing that sits between sign-in and the portal.
 *
 * One "Ask Alex" prompt (typed or spoken, same engine as the floating orb) and
 * the four people pillars. Clicking Talent Acquisition opens the existing portal
 * for the signed-in role (RBAC is enforced there, unchanged). The other three
 * are placeholders until their destinations are defined.
 *
 * The look follows Alex's guided-tour intro: a plum→near-black field, white
 * type, the JazzWorld crimson/plum gradient on the accents.
 */
import * as React from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import {
  Sparkles, Mic, ArrowUp, LogOut,
  Briefcase, HeartHandshake, TrendingUp, DoorOpen, GraduationCap, Users,
} from "lucide-react";
import { getSession, hubApi, signOut, taApi } from "@/lib/api";
import { firstHiringPage, isEmployee } from "@/config/nav";
import { useMyPermissions } from "@/lib/permissions";
import { AlexAssistant } from "@/components/alex/alex-assistant";
import { AlexMascot } from "@/components/alex/alex-mascot";

// Offboarding Buddy ("Jazzmin") is a separate deployed app. Its URL can be
// overridden per environment; it defaults to the production deployment.
const OFFBOARDING_URL =
  process.env.NEXT_PUBLIC_OFFBOARDING_URL || "https://jazzmin-people-org.apps.ocpv2.jazz.com.pk/";

// Ascend (the learning platform) is a separate deployed app. Same as above:
// overridable per environment, defaulting to the production deployment.
const ASCEND_URL =
  process.env.NEXT_PUBLIC_ASCEND_URL || "https://ascend-people-org.apps.ocpv2.jazz.com.pk/";

type Pillar = {
  key: string; title: string;
  icon: React.ComponentType<{ className?: string }>;
  grad: string; glow: string;
  href?: string;        // set → an active pillar that navigates here (internal, or an external app URL)
  sso?: "offboarding" | "ascend";  // open via a single-sign-on hand-off to that app
  managerUp?: boolean;  // only for manager / HR / admin — hidden from pure employees
  alumniAdmin?: boolean; // only for Alumni App admins (perms.alumni_admin)
};

const PILLARS: Pillar[] = [
  { key: "ta", title: "Hiring", icon: Briefcase, href: "/dashboard", managerUp: true,
    grad: "linear-gradient(135deg, #FB7185 0%, #F59E0B 100%)", glow: "rgba(251,113,133,0.50)" },
  { key: "el", title: "Employee Lifecycle", icon: HeartHandshake, href: "/marketplace",
    grad: "linear-gradient(135deg, #2DD4BF 0%, #06B6D4 100%)", glow: "rgba(45,212,191,0.45)" },
  { key: "pm", title: "Reward Performance", icon: TrendingUp,
    grad: "linear-gradient(135deg, #818CF8 0%, #3B82F6 100%)", glow: "rgba(99,102,241,0.45)" },
  { key: "asc", title: "Ascend Learning", icon: GraduationCap, href: ASCEND_URL, sso: "ascend",
    grad: "linear-gradient(135deg, #34D399 0%, #059669 100%)", glow: "rgba(16,185,129,0.45)" },
  { key: "off", title: "Offboarding Journey", icon: DoorOpen, href: OFFBOARDING_URL, sso: "offboarding",
    grad: "linear-gradient(135deg, #E879F9 0%, #A855F7 100%)", glow: "rgba(217,70,239,0.45)" },
  { key: "alum", title: "Alumni App Admin", icon: Users, href: "/alumni-admin", alumniAdmin: true,
    grad: "linear-gradient(135deg, #FB923C 0%, #DB2777 100%)", glow: "rgba(219,39,119,0.45)" },
];

// /hub?open=<app> — the separate apps send people back here to (re)open them.
const OPEN_ALIASES: Record<string, string> = { ascend: "asc", asc: "asc", offboarding: "off", off: "off" };

// /hub?problem=<app>_<reason> — why a separate app refused the hand-off.
const PROBLEMS: Record<string, { title: string; description: string }> = {
  ascend_notfound: { title: "You don't have an Ascend account yet",
    description: "Ask your L&D administrator to add you in Ascend (Admin → People)." },
  ascend_invalid: { title: "The sign-in to Ascend expired",
    description: "Open Ascend Learning again." },
  ascend_unavailable: { title: "Ascend sign-in isn't set up yet",
    description: "The administrator needs to set ASCEND_SSO_SECRET on the Ascend deployment." },
  offboarding_failed: { title: "Couldn't sign you in to Offboarding",
    description: "Open Offboarding Journey again. If it keeps happening, tell your administrator." },
  default: { title: "That app couldn't sign you in", description: "Please open it again from here." },
};

export default function HubPage() {
  const router = useRouter();
  const [mounted, setMounted] = React.useState(false);
  const [role, setRole] = React.useState<string | null>(null);
  const { data: perms } = useMyPermissions();
  const hiringStart = isEmployee(role) ? firstHiringPage(role, perms) : null;
  const [name, setName] = React.useState("");
  const [q, setQ] = React.useState("");

  React.useEffect(() => {
    const s = getSession();
    setRole(s?.role || null);
    const raw = (s?.name || s?.email?.split("@")[0] || "").trim();
    const first = raw ? raw.split(/[ ._]/)[0] : "";
    setName(first ? first.charAt(0).toUpperCase() + first.slice(1) : "");
    setMounted(true);
  }, []);

  // Ascend and Offboarding Buddy have no sign-in of their own: a visitor without
  // a session, and anyone who signs out there, is sent here as /hub?open=<app>
  // (after the Nucleus login if needed), and we open that app through the
  // hand-off. ?problem=<app>_<reason> explains a hand-off the app refused.
  React.useEffect(() => {
    if (!mounted) return;
    const sp = new URLSearchParams(window.location.search);
    const open = OPEN_ALIASES[sp.get("open") || ""];
    const problem = sp.get("problem") || "";
    if (!open && !problem) return;
    router.replace("/hub");
    if (problem) {
      const msg = PROBLEMS[problem] || PROBLEMS.default;
      toast.error(msg.title, { description: msg.description, duration: 10000 });
      return;
    }
    const pillar = PILLARS.find((x) => x.key === open);
    if (!pillar) return;
    // Loop guard: if this app sent us back again within a few seconds of the
    // last hand-off, its sign-in isn't sticking — say so instead of bouncing.
    const key = `nucleus:auto-open:${open}`;
    let last = 0;
    try { last = Number(sessionStorage.getItem(key) || 0); } catch { /* storage blocked */ }
    if (Date.now() - last < 20000) {
      toast.error(`${pillar.title} didn't keep you signed in`, {
        description: "Please try again in a moment. If it keeps happening, tell your administrator.", duration: 10000 });
      return;
    }
    try { sessionStorage.setItem(key, String(Date.now())); } catch { /* storage blocked */ }
    void openPillar(pillar);
  }, [mounted]); // eslint-disable-line react-hooks/exhaustive-deps

  const greeting = React.useMemo(() => {
    const h = new Date().getHours();
    return h < 12 ? "Good morning" : h < 17 ? "Good afternoon" : "Good evening";
  }, []);

  function ask() {
    const text = q.trim();
    if (!text) return;
    window.dispatchEvent(new CustomEvent("alex:ask", { detail: { text } }));
    setQ("");
  }

  async function openPillar(p: Pillar) {
    // Admins see who opens which area (Admin Console → Hub visits).
    hubApi.open(p.key, !p.href);
    // A separate app with single sign-on: hand the signed-in identity over so it
    // opens already signed in (Offboarding Buddy → console/interview; Ascend →
    // the learner's or admin's account).
    if (p.sso) {
      try {
        const { url } = await (p.sso === "ascend" ? taApi.ascendSsoUrl() : taApi.offboardingSsoUrl());
        window.location.href = url;
      } catch (e: any) {
        // The app has no sign-in of its own any more, so never fall back to its
        // address (it would only send us straight back): explain instead.
        const detail = String(e?.message || "").replace(/^\d+:\s*/, "").replace(/^\{"detail":"|"\}$/g, "");
        toast.error(`${p.title} couldn't open just now`, {
          description: detail || "Please try again in a moment.", duration: 10000 });
      }
      return;
    }
    if (p.href) {
      // A full URL is a separate deployed app — navigate the browser there; an
      // internal path uses the app router. An employee given hiring features
      // lands on the first hiring page they may open.
      if (/^https?:\/\//.test(p.href)) window.location.href = p.href;
      else router.push(p.key === "ta" && isEmployee(role) ? (hiringStart || p.href) : p.href);
      return;
    }
    toast(`${p.title} — coming soon`, { description: "We'll wire this pillar up next." });
  }

  // A pure employee (not a manager / HR / admin) only sees Employee Lifecycle +
  // the "soon" pillars — unless an admin gave them a hiring feature (People &
  // permissions), then Talent Acquisition shows too.
  // The Alumni App Admin pillar shows only for the seeded/allowed admins
  // (backend decides, via perms.alumni_admin on /me/permissions).
  const visiblePillars = PILLARS
    .filter((p) => !(p.managerUp && isEmployee(role) && !hiringStart))
    .filter((p) => !p.alumniAdmin || !!perms?.alumni_admin);

  // One module as a horizontal pill, used in both the desktop rail and the
  // stacked mobile list.
  const card = (p: Pillar) => (
    <button
      key={p.key}
      type="button"
      onClick={() => openPillar(p)}
      className="group flex w-full items-center gap-4 rounded-2xl border border-white/12 bg-white/[0.06] px-5 py-4 text-left shadow-lg backdrop-blur transition-all hover:scale-[1.02] hover:border-white/25 hover:bg-white/[0.10]"
    >
      <span
        className="flex h-14 w-14 shrink-0 items-center justify-center rounded-xl text-white"
        style={{ backgroundImage: p.grad, boxShadow: `0 6px 18px -6px ${p.glow}` }}
      >
        <p.icon className="h-7 w-7" />
      </span>
      <span className="flex items-center gap-1.5 text-base font-semibold text-white">
        {p.title}
        {!p.href && (
          <span className="rounded-full bg-white/10 px-1.5 py-0.5 text-[8px] font-semibold uppercase tracking-wider text-white/55">Soon</span>
        )}
      </span>
    </button>
  );

  return (
    <main
      className="relative flex h-[100svh] w-full flex-col overflow-hidden text-white"
      style={{ background: "radial-gradient(130% 120% at 50% 36%, rgba(90,2,78,0.95), rgba(18,2,15,0.98))" }}
    >
      {/* brand glow */}
      <div
        aria-hidden
        className="pointer-events-none absolute inset-0"
        style={{
          background:
            "radial-gradient(55% 45% at 82% 10%, rgba(216,70,120,0.18), transparent 70%)," +
            "radial-gradient(50% 42% at 10% 88%, rgba(124,28,95,0.24), transparent 70%)",
        }}
      />

      {/* top bar */}
      <header className="relative z-10 flex items-center justify-between px-6 py-5 sm:px-10">
        <div className="flex items-center gap-3">
          <span
            className="relative inline-block h-12 w-12 shrink-0 overflow-hidden rounded-full"
            style={{ boxShadow: "0 2px 14px -2px rgba(0,0,0,0.55)" }}
          >
            <img src="/jazzworld_logo.jpeg" alt="JazzWorld" className="h-full w-full scale-[1.14] object-cover" />
          </span>
          <span className="flex flex-col leading-none">
            <span className="text-[26px] font-extrabold tracking-tight sm:text-[28px]">People Nucleus</span>
            <span className="mt-1 text-[11px] font-semibold uppercase tracking-[0.24em] text-white/60">by JazzWorld</span>
          </span>
        </div>
        {mounted && (
          <button
            onClick={() => { signOut(); router.replace("/login"); }}
            className="inline-flex items-center gap-2 rounded-full border border-white/20 bg-white/10 px-5 py-2.5 text-sm font-semibold text-white/90 transition-colors hover:bg-white/20 hover:text-white"
          >
            <LogOut className="h-4 w-4" /> Sign out
          </button>
        )}
      </header>

      {/* center: greeting + Ask Alex, with the modules as a vertical rail */}
      <section className="relative z-10 flex-1 overflow-hidden">
        {/* module rail — a vertical column down the left on wider screens */}
        <nav className="absolute left-6 top-1/2 hidden w-72 -translate-y-1/2 flex-col gap-3 sm:left-10 lg:flex">
          {visiblePillars.map(card)}
        </nav>

        {/* greeting + Ask Alex, centred on the page */}
        <div className="flex h-full flex-col items-center justify-center gap-8 px-6">
          <div className="w-full max-w-2xl">
            <h1 className="text-center text-3xl font-extrabold tracking-tight sm:text-4xl" style={{ textWrap: "balance" } as React.CSSProperties}>
              {mounted && name ? `${greeting}, ${name}.` : "Where should we start?"}
            </h1>

            {/* Ask Alex */}
            <form onSubmit={(e) => { e.preventDefault(); ask(); }} className="mt-4 w-full">
              <div className="flex items-center gap-2 rounded-2xl border border-white/15 bg-white/[0.06] px-3 py-2 shadow-xl backdrop-blur transition-colors focus-within:border-rose-300/50 focus-within:bg-white/[0.09]">
                <Sparkles className="ml-1 h-5 w-5 shrink-0 text-rose-200/80" />
                <input
                  value={q}
                  onChange={(e) => setQ(e.target.value)}
                  placeholder="Ask Alex…  e.g. “open candidates” or “show the AI Engineer pipeline”"
                  aria-label="Ask Alex"
                  className="min-w-0 flex-1 bg-transparent px-1 py-2 text-[15px] text-white placeholder:text-white/45 outline-none"
                />
                <button
                  type="button"
                  onClick={() => window.dispatchEvent(new CustomEvent("alex:listen"))}
                  aria-label="Talk to Alex"
                  className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl text-white/70 transition-colors hover:bg-white/10 hover:text-white"
                >
                  <Mic className="h-5 w-5" />
                </button>
                <button
                  type="submit"
                  disabled={!q.trim()}
                  aria-label="Send to Alex"
                  className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl text-white shadow-lg transition-transform enabled:hover:scale-105 disabled:opacity-40"
                  style={{ backgroundImage: "linear-gradient(135deg, #5A024E 0%, #880939 100%)" }}
                >
                  <ArrowUp className="h-5 w-5" />
                </button>
              </div>
            </form>
          </div>

          {/* module rail on small screens — stacked under the greeting */}
          <nav className="flex w-full max-w-sm flex-col gap-3 lg:hidden">
            {visiblePillars.map(card)}
          </nav>
        </div>
      </section>

      {/* Alex mascot — pinned to the bottom-right, tap to talk */}
      <button
        type="button"
        onClick={() => window.dispatchEvent(new CustomEvent("alex:listen"))}
        title="Tap to talk to Alex"
        aria-label="Tap to talk to Alex"
        className="group fixed bottom-4 right-4 z-30 cursor-pointer rounded-full transition-transform hover:scale-[1.05] active:scale-95 sm:bottom-6 sm:right-6"
      >
        <span
          aria-hidden
          className="pointer-events-none absolute left-1/2 top-1/2 h-[150px] w-[150px] -translate-x-1/2 -translate-y-1/2 rounded-full"
          style={{ background: "radial-gradient(closest-side, rgba(204,52,102,0.38), rgba(134,34,122,0.14) 55%, transparent 72%)", filter: "blur(8px)" }}
        />
        <AlexMascot size={132} />
      </button>

      {/* Alex — voice + the floating panel. The launcher orb stays hidden; the
          bottom-right mascot above is the launcher. */}
      <AlexAssistant hideLauncher />
    </main>
  );
}
