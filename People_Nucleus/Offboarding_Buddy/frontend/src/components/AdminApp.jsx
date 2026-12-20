import React, { useEffect, useRef, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { BellRing, ChartColumn, DoorOpen, House, LogOut, Palette, ShieldAlert, ShieldCheck, Users } from "lucide-react";
import AdminLogin from "./AdminLogin.jsx";
import { adminLocalLogin, nucleusHub, nucleusSignIn, nucleusOpenOffboarding } from "../nucleus.js";
import HomePage from "./home/HomePage.jsx";
import AdminInterviewList from "./AdminInterviewList.jsx";
import LeaverRecord from "./exits/LeaverRecord.jsx";
import InsightsReport from "./insights/InsightsReport.jsx";
import AlertsPage from "./insights/AlertsPage.jsx";
import AssistantPanel from "./assistant/AssistantPanel.jsx";
import "../people-os.css";
import AdminAccess from "./admin/AdminAccess.jsx";
import AdminIncidents from "./admin/AdminIncidents.jsx";
import AdminProfile from "./AdminProfile.jsx";
import ErrorBoundary from "./ErrorBoundary.jsx";
import { Avatar, GlassField } from "./admin/ui.jsx";
import { groupAlerts } from "./insights/AlertsPage.jsx";
import { api, setSsoToken } from "../api.js";
import BrandMark from "./BrandMark.jsx";

/* Tabs for the work itself; Access is a set-up page, so it lives in the account
   menu. Tabs follow the role (backend/src/access.js): Employee Relations works only
   with disclosures and never sees the HR record. */
const HR_TABS = [
  { id: "home", label: "Home", icon: House },
  { id: "interviews", label: "Exits", icon: Users },
  { id: "alerts", label: "Alerts", icon: BellRing }
];
const MENU_PAGES = [
  { id: "access", label: "Access", icon: ShieldCheck }
];

/* Tazeen's "People OS" look is the default; her theme isn't final, so the console can
   switch back to the glass look from the account menu (remembered per browser). */
/* The console's look. "jazzworld" (the default) is glossy see-through panels on a
   maroon-to-pink gradient, matching Jazzmin's orb; Tazeen's People OS and the original
   glass look stay one click away in the account menu. Only surfaces change: every
   page shows the same data in the same layout. */
const THEMES = { jazzworld: "JazzWorld", "people-os": "Light Theme", glass: "Original" };
const THEME_ORDER = ["jazzworld", "people-os", "glass"];
function readTheme() {
  try {
    const t = localStorage.getItem("jw_admin_look");
    return THEMES[t] ? t : "jazzworld";
  } catch (e) {
    return "jazzworld";
  }
}
const ER_TABS = [{ id: "incidents", label: "Incidents", icon: ShieldAlert }];
// A dedicated Disclosures tab for HR console users the backend lets read disclosures
// (the DISCLOSURE_EMAILS allowlist). Reuses the "incidents" id, so it renders the same
// AdminIncidents view ER sees. Everyone else never gets this tab.
const DISCLOSURE_TAB = { id: "incidents", label: "Disclosures", icon: ShieldAlert };
const isHr = me => Boolean(me && me.role !== "er");
// true only for an HR user the backend cleared to read disclosures via the allowlist.
const hasDisclosureTab = me => isHr(me) && Boolean(me && me.canSeeDisclosures);
const tabsFor = me => {
  if (me && me.role === "er") return ER_TABS;
  return hasDisclosureTab(me) ? [...HR_TABS, DISCLOSURE_TAB] : HR_TABS;
};
// every page this person can open: the tabs, plus the account-menu pages for HR.
// "insights" (the full quarterly report) is reachable from the Home dashboard's
// "See the full report" / "Leadership brief" links, but is no longer a nav tab.
const pagesFor = me => {
  if (me && me.role === "er") return ER_TABS;
  const base = [...HR_TABS, { id: "insights", label: "Insights", icon: ChartColumn }, ...MENU_PAGES];
  return hasDisclosureTab(me) ? [...base, DISCLOSURE_TAB] : base;
};

/* Closes a popover when the user clicks anywhere outside it. */
function useDismiss(open, onClose) {
  const ref = useRef(null);
  useEffect(() => {
    if (!open) return undefined;
    const onDown = e => {
      if (ref.current && !ref.current.contains(e.target)) onClose();
    };
    const onKey = e => e.key === "Escape" && onClose();
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open, onClose]);
  return ref;
}

const popIn = {
  initial: { opacity: 0, y: -6, scale: 0.98 },
  animate: { opacity: 1, y: 0, scale: 1 },
  exit: { opacity: 0, y: -6, scale: 0.98 },
  transition: { duration: 0.16 }
};

function UserMenu({ me, onLogout, onTakeInterview, theme, onTheme, onGo, current }) {
  const [open, setOpen] = useState(false);
  const ref = useDismiss(open, () => setOpen(false));
  const name = (me && me.name) || "HR Admin";
  const detail = (me && me.email) || "People team console";
  return (
    <div className="relative" ref={ref}>
      <button
        type="button"
        onClick={() => setOpen(o => !o)}
        className="glass rounded-full p-1 transition hover:bg-white/80"
        aria-label="Account menu"
        aria-expanded={open}
      >
        <Avatar name={name} tone="ember" size="h-8 w-8 text-[11px]" />
      </button>
      <AnimatePresence>
        {open && (
          <motion.div {...popIn} className="absolute right-0 z-40 mt-2 w-60 glass-pop rounded-2xl p-2">
            <div className="px-3 pb-2 pt-1.5">
              <p className="truncate text-sm font-semibold text-zinc-800">{name}</p>
              <p className="truncate text-xs text-zinc-400">{detail}</p>
            </div>
            {isHr(me) &&
              MENU_PAGES.map(pg => {
                const Icon = pg.icon;
                return (
                  <button
                    key={pg.id}
                    type="button"
                    onClick={() => {
                      setOpen(false);
                      onGo(pg.id);
                    }}
                    aria-current={current === pg.id ? "page" : undefined}
                    className={`flex w-full items-center gap-2 rounded-xl px-3 py-2 text-sm font-medium transition hover:bg-slate-100 hover:text-zinc-900 ${current === pg.id ? "bg-slate-100 text-zinc-900" : "text-zinc-600"}`}
                  >
                    <Icon size={15} /> {pg.label}
                  </button>
                );
              })}
            <div className="my-1 border-t border-slate-100" />
            <button
              type="button"
              onClick={() => onTheme(THEME_ORDER[(THEME_ORDER.indexOf(theme) + 1) % THEME_ORDER.length])}
              className="flex w-full items-center gap-2 rounded-xl px-3 py-2 text-sm font-medium text-zinc-600 transition hover:bg-slate-100 hover:text-zinc-900"
            >
              <Palette size={15} /> Look: {THEMES[theme]}
            </button>
            {onTakeInterview && (
              <button
                type="button"
                onClick={onTakeInterview}
                className="flex w-full items-center gap-2 rounded-xl px-3 py-2 text-sm font-medium text-zinc-600 transition hover:bg-slate-100 hover:text-zinc-900"
              >
                <DoorOpen size={15} /> Take the interview myself
              </button>
            )}
            <button
              type="button"
              onClick={onLogout}
              className="flex w-full items-center gap-2 rounded-xl px-3 py-2 text-sm font-medium text-zinc-600 transition hover:bg-rose-50 hover:text-rose-600"
            >
              <LogOut size={15} /> Sign out
            </button>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

export default function AdminApp() {
  const [token, setToken] = useState(sessionStorage.getItem("jw_admin_token") || "");
  const [openId, setOpenId] = useState(null);
  // a person's page: "record" (the analysis) or "answers" (everything they said)
  const [openView, setOpenView] = useState("record");
  // the Alerts tab: pattern alerts, or disclosures for those allowed to see them
  const [alertsView, setAlertsView] = useState("patterns");
  const [attention, setAttention] = useState({ alerts: 0, disclosures: 0 });
  const [alertFocus, setAlertFocus] = useState(null);
  // what the assistant (Jazzmin) asked to show: filters for the Exits list, the report's quarter/entity/department
  const [assistantFilter, setAssistantFilter] = useState(null);
  const [reportParams, setReportParams] = useState(null);
  const [theme, setThemeState] = useState(readTheme);
  const setTheme = t => {
    setThemeState(t);
    try {
      localStorage.setItem("jw_admin_look", t);
    } catch (e) {}
  };
  const [tab, setTab] = useState("home");
  const [rows, setRows] = useState(null);
  const [rowsError, setRowsError] = useState("");
  // Shared between the Overview search and the Interviews list.
  const [search, setSearch] = useState("");
  const [listFilter, setListFilter] = useState(null); // null | 'completed' | 'progress' | 'risk'
  // Bumped when leaving a report, so the dashboard reflects interviews that finished meanwhile.
  const [refreshKey, setRefreshKey] = useState(0);
  // Whether the server can email codes, asked once before showing the login form.
  const [authConfig, setAuthConfig] = useState(null);
  const [authReady, setAuthReady] = useState(false);
  const [notice, setNotice] = useState("");
  const [me, setMe] = useState(null);

  function startSession(session) {
    sessionStorage.setItem("jw_admin_token", session);
    setToken(session);
  }

  useEffect(() => {
    let live = true;
    api
      .adminAuthConfig()
      .then(config => live && setAuthConfig(config))
      .catch(() => {})
      .finally(() => live && setAuthReady(true));
    return () => {
      live = false;
    };
  }, []);

  // Who is signed in, for the account menu; also confirms a session kept from earlier.
  useEffect(() => {
    if (!authReady || !token || me) return;
    api.adminMe(token).then(setMe).catch(() => {});
  }, [authReady, token, me]);

  // Employee Relations opens on Incidents; everyone else on Home.
  useEffect(() => {
    if (me && !pagesFor(me).some(t => t.id === tab)) setTab(tabsFor(me)[0].id);
  }, [me]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!authReady || !token || !isHr(me)) return undefined;
    let live = true;
    setRowsError("");
    api
      .adminInterviews(token)
      .then(res => live && setRows(Array.isArray(res && res.interviews) ? res.interviews : []))
      .catch(e => live && setRowsError(e.message || "Request failed"));
    // the number on the Alerts tab: open alerts (grouped as the tab shows them) + open disclosures
    Promise.all([
      api.alerts(token).then(d => groupAlerts(d.alerts.filter(a => ["open", "acknowledged"].includes(a.status))).length).catch(() => 0),
      me.canSeeDisclosures ? api.adminIncidents(token).then(d => (d.incidents || []).filter(x => x.status !== "closed").length).catch(() => 0) : 0
    ]).then(([alerts, disclosures]) => live && setAttention({ alerts, disclosures }));
    return () => {
      live = false;
    };
  }, [authReady, token, refreshKey, me]);

  function logout() {
    // Sign out on the first click, with no wait: clear the stored token and fire
    // the server-side revocation without blocking. api.adminLogout is sent with
    // keepalive, so the browser delivers it even as we navigate away — the token
    // is ended on the server, not only in the browser.
    const t = token;
    sessionStorage.removeItem("jw_admin_token");
    if (t) api.adminLogout(t).catch(() => {});

    // Full sign out: land on the Nucleus sign-in page (which also clears the
    // Nucleus session). Navigate BEFORE clearing React state and return — if we
    // set token to "" first, the re-render trips the "no session" guard below,
    // which does window.location.replace(nucleusOpenOffboarding()) and bounces
    // the user straight back into the console. That race was the sign-out bug.
    if (!adminLocalLogin()) {
      window.location.replace(nucleusSignIn());
      return;
    }

    // Break-glass local login: no redirect — clear state to show the sign-in form.
    setToken("");
    setMe(null);
    setOpenId(null);
    setRows(null);
  }

  // An admin who needs to give the interview themselves: swap their admin session
  // for an employee one for their own email, and go to the interview.
  async function takeInterview() {
    try {
      const res = await api.selfInterview(token);
      setSsoToken(res.token);
      sessionStorage.removeItem("jw_admin_token");
      window.location.href = "/";
    } catch (e) {
      setNotice("Couldn't start the interview just now. Please try again.");
    }
  }

  // Sessions end after a working day, or when the address leaves ADMIN_EMAILS.
  useEffect(() => {
    const expired = () => {
      sessionStorage.removeItem("jw_admin_token");
      // Through Nucleus again: it signs them back in and reopens Offboarding.
      if (!adminLocalLogin()) {
        window.location.href = nucleusOpenOffboarding();
        return;
      }
      logout();
      setNotice("Your session has ended. Sign in again to continue.");
    };
    window.addEventListener("jw-admin-unauthorized", expired);
    return () => window.removeEventListener("jw-admin-unauthorized", expired);
  }, []);

  function closeReport() {
    setOpenId(null);
    setOpenView("record");
    setRefreshKey(k => k + 1);
  }

  /* Jazzmin's "show me…": open the tab she names with her filters applied. */
  function assistantNavigate(nav) {
    if (!nav || !nav.tab) return;
    if (nav.recordId) return openExit(nav.recordId);
    if (nav.tab === "overview" || nav.tab === "home") return goTo(tabsFor(me)[0].id);
    if (nav.tab === "incidents" && isHr(me)) {
      if (hasDisclosureTab(me)) return goTo("incidents");
      setAlertsView(me && me.canSeeDisclosures ? "disclosures" : "patterns");
      return goTo("alerts");
    }
    if (nav.tab === "exits") {
      setAssistantFilter(nav.filters && Object.keys(nav.filters).length ? nav.filters : null);
      setListFilter(null);
      return goTo("interviews");
    }
    if (nav.tab === "insights") {
      setReportParams({ quarter: nav.quarter || "", entity: nav.entity || "", department: nav.department || "" });
      return goTo("insights");
    }
    if (nav.tab === "alerts") {
      setAlertFocus(nav.alertId || null);
      setAlertsView("patterns");
      return goTo("alerts");
    }
    if (pagesFor(me).some(t => t.id === nav.tab)) goTo(nav.tab);
  }

  // finished interviews open on the exit record; unfinished ones on what they said so far
  function openExit(id) {
    const row = (rows || []).find(r => r.id === id);
    setOpenView(!row || row.status === "completed" ? "record" : "answers");
    setOpenId(id);
  }
  const openRow = openId ? (rows || []).find(r => r.id === openId) : null;
  const hasRecord = !openRow || openRow.status === "completed";

  /* The switch at the top of a person's page: the analysis, or everything they said. */
  const viewSwitch = hasRecord ? (
    <div className="seg" role="group" aria-label="View">
      <button type="button" aria-pressed={openView === "record"} onClick={() => setOpenView("record")}>
        Exit record
      </button>
      <button type="button" aria-pressed={openView === "answers"} onClick={() => setOpenView("answers")}>
        Interview answers
      </button>
    </div>
  ) : null;

  // With a dedicated Disclosures tab (the allowlist), Alerts stays pattern-only — no
  // toggle. The in-Alerts toggle remains only for console-wide sharing, which has no tab.
  const alertsSwitch =
    me && me.canSeeDisclosures && !hasDisclosureTab(me) ? (
      <div className="seg" role="group" aria-label="Alerts">
        <button type="button" aria-pressed={alertsView === "patterns"} onClick={() => setAlertsView("patterns")}>
          Pattern alerts <span className="count">{attention.alerts}</span>
        </button>
        <button type="button" aria-pressed={alertsView === "disclosures"} onClick={() => setAlertsView("disclosures")}>
          Disclosures <span className="count">{attention.disclosures}</span>
        </button>
      </div>
    ) : null;

  function goTo(nextTab, opts = {}) {
    setOpenId(null);
    setTab(nextTab);
    if (opts.filter !== undefined) setListFilter(opts.filter);
    if (nextTab === "interviews" && opts.filter === undefined) setListFilter(null);
  }

  if (!authReady) {
    return (
      <div className="relative flex min-h-screen items-center justify-center">
        <GlassField />
        <p className="relative z-10 text-sm font-medium text-zinc-500">Loading…</p>
      </div>
    );
  }

  if (!token && !adminLocalLogin()) {
    // No console sign-in here: Nucleus signs people in and opens Offboarding.
    window.location.replace(nucleusOpenOffboarding());
    return (
      <div className="relative flex min-h-screen items-center justify-center">
        <GlassField />
        <p className="relative z-10 text-sm font-medium text-zinc-500">Taking you to People Nucleus…</p>
      </div>
    );
  }

  if (!token) {
    return (
      <AdminLogin
        config={authConfig}
        notice={notice}
        onLogin={t => {
          setNotice("");
          startSession(t);
        }}
      />
    );
  }

  return (
    <div className="relative min-h-screen p-3 sm:p-5 lg:p-6" data-admin-theme={theme}>
      <GlassField />
      <div className="glass-shell relative z-10 mx-auto min-h-[calc(100vh-3rem)] max-w-[1480px] rounded-3xl">
        {/* ---- Top navigation -------------------------------------------- */}
        <header className="console-header sticky top-0 z-30 rounded-t-3xl border-b border-white/50 bg-white/30 backdrop-blur-2xl">
          <div className="flex items-center gap-4 px-5 py-4 sm:px-8">
            <button type="button" onClick={() => goTo(tabsFor(me)[0].id)} className="flex shrink-0 items-center gap-3" title="Home">
              <BrandMark />
              <span className="hidden text-left leading-tight sm:block">
                <span className="block text-[15px] font-bold tracking-tight text-zinc-900">Jazzmin</span>
                <span className="block text-xs font-medium text-zinc-400">Exit Interviews</span>
              </span>
            </button>

            <nav className="mx-auto flex items-center gap-1 glass rounded-full p-1" aria-label="Console sections">
              {tabsFor(me).map(t => {
                const active = !openId && tab === t.id;
                const Icon = t.icon;
                return (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => goTo(t.id)}
                    aria-current={active ? "page" : undefined}
                    className={`relative flex items-center gap-2 rounded-full px-3.5 py-2 text-sm font-medium transition-colors sm:px-5 ${
                      active ? "text-white" : "text-zinc-500 hover:text-zinc-900"
                    }`}
                  >
                    {active && (
                      <motion.span
                        layoutId="activeNavPill"
                        className="nav-active absolute inset-0 rounded-full bg-zinc-900"
                        transition={{ type: "spring", stiffness: 420, damping: 34 }}
                      />
                    )}
                    <Icon size={15} className="relative z-10" />
                    <span className="relative z-10 hidden md:inline">{t.label}</span>
                    {/* Alerts carries the disclosures count only when they share the Alerts tab (no
                        dedicated Disclosures tab); with the tab, each count sits on its own tab. */}
                    {t.id === "alerts" && (hasDisclosureTab(me) ? attention.alerts : attention.alerts + attention.disclosures) > 0 && (
                      <span className="nav-badge" aria-label={`${hasDisclosureTab(me) ? attention.alerts : attention.alerts + attention.disclosures} need attention`}>
                        {hasDisclosureTab(me) ? attention.alerts : attention.alerts + attention.disclosures}
                      </span>
                    )}
                    {t.id === "incidents" && hasDisclosureTab(me) && attention.disclosures > 0 && (
                      <span className="nav-badge" aria-label={`${attention.disclosures} need attention`}>
                        {attention.disclosures}
                      </span>
                    )}
                  </button>
                );
              })}
            </nav>

            <div className="flex shrink-0 items-center gap-2">
              {/* Home — back to the Nucleus hub (the "Good afternoon" landing). */}
              <a
                href={nucleusHub()}
                title="Nucleus home"
                className="inline-flex items-center gap-1.5 rounded-full border border-zinc-200 px-3 py-1.5 text-sm font-semibold text-zinc-600 transition hover:bg-zinc-100 dark:border-white/15 dark:text-zinc-300 dark:hover:bg-white/10"
              >
                <House size={15} /> Home
              </a>
              <UserMenu me={me} onLogout={logout} onTakeInterview={takeInterview} theme={theme} onTheme={setTheme} onGo={goTo} current={!openId ? tab : null} />
            </div>
          </div>
        </header>

        {/* ---- Views ------------------------------------------------------ */}
        <main className="px-5 pb-10 pt-6 sm:px-8">
          <ErrorBoundary onReset={closeReport}>
            <AnimatePresence mode="wait">
              <motion.div
                key={openId ? `report-${openId}-${openView}` : tab}
                initial={{ opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -8 }}
                transition={{ duration: 0.22 }}
              >
                {openId && openView === "record" && hasRecord ? (
                  <LeaverRecord
                    token={token}
                    id={openId}
                    onBack={closeReport}
                    toolbar={viewSwitch}
                    onOpenAlert={id => {
                      setAlertFocus(id);
                      setAlertsView("patterns");
                      goTo("alerts");
                    }}
                  />
                ) : openId ? (
                  <>
                    <div className="pos" style={{ maxWidth: 1160, margin: "0 auto 18px", display: "flex", flexWrap: "wrap", alignItems: "center", gap: 24, padding: "8px 0" }}>
                      <button type="button" className="link muted" style={{ fontWeight: 500 }} onClick={closeReport}>
                        Exits
                      </button>
                      <span className="muted">/</span>
                      <span className="muted" style={{ fontWeight: 500 }}>
                        {(openRow && openRow.employeeName) || "Interview"}
                      </span>
                      {viewSwitch}
                    </div>
                    <div style={{ maxWidth: 1160, margin: "0 auto" }}>
                      <AdminProfile token={token} id={openId} onBack={closeReport} embedded />
                    </div>
                  </>
                ) : tab === "home" ? (
                  <HomePage
                    token={token}
                    me={me}
                    rows={rows}
                    onOpenExit={openExit}
                    onGo={goTo}
                    onOpenAlert={id => {
                      setAlertFocus(id);
                      setAlertsView("patterns");
                      goTo("alerts");
                    }}
                    onOpenDisclosures={() => {
                      if (hasDisclosureTab(me)) return goTo("incidents");
                      setAlertsView("disclosures");
                      goTo("alerts");
                    }}
                    onOpenReport={quarter => {
                      setReportParams({ quarter: quarter || "", entity: "", department: "" });
                      goTo("insights");
                    }}
                  />
                ) : tab === "interviews" ? (
                  <AdminInterviewList
                    rows={rows}
                    error={rowsError}
                    search={search}
                    onSearch={setSearch}
                    filter={listFilter}
                    onFilter={setListFilter}
                    onOpen={openExit}
                    assistantFilter={assistantFilter}
                    onClearAssistant={() => setAssistantFilter(null)}
                  />
                ) : tab === "access" ? (
                  <AdminAccess token={token} />
                ) : tab === "incidents" ? (
                  <AdminIncidents token={token} />
                ) : tab === "alerts" && alertsView === "disclosures" && me && me.canSeeDisclosures ? (
                  <>
                    <div className="pos" style={{ maxWidth: 1120, margin: "0 auto 18px", padding: "8px 0" }}>
                      {alertsSwitch}
                    </div>
                    <div style={{ maxWidth: 1120, margin: "0 auto" }}>
                      <AdminIncidents token={token} />
                    </div>
                  </>
                ) : tab === "alerts" ? (
                  <AlertsPage token={token} focusId={alertFocus} onOpenExit={openExit} toolbar={alertsSwitch} />
                ) : (
                  <InsightsReport key={JSON.stringify(reportParams)} token={token} onOpenExit={openExit} initialParams={reportParams} />
                )}
              </motion.div>
            </AnimatePresence>
          </ErrorBoundary>
        </main>
      </div>
      {me && (
        <AssistantPanel
          token={token}
          me={me}
          page={{ tab: openId ? "record" : tab === "interviews" ? "exits" : tab === "alerts" && alertsView === "disclosures" ? "incidents" : tab, recordId: openId || null }}
          onNavigate={assistantNavigate}
        />
      )}
    </div>
  );
}
