"use client";
/**
 * Alumni App Admin — the console for JazzWorld Connect, opened from the Nucleus
 * home page. Visible only to Alumni App admins (seeded + anyone they add). The
 * backend enforces access on every call; this page also guards client-side so a
 * non-admin who lands here is sent back to the home page.
 *
 * Tabs:
 *   • App admins — add / remove admins (synced through the Nucleus DB).
 *   • Events     — create & publish the events/webinars the app shows.
 * Referrals and in-app applications flow straight into the Talent Acquisition
 * pipeline; business referrals get their own tab as that lands.
 */
import * as React from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import {
  Users, ArrowLeft, LogOut, Trash2, ShieldCheck, Plus, Loader2,
  CalendarDays, GitBranch, Building2, FileText, MapPin, Video,
  Newspaper, Star, Gift, CreditCard, Home as HomeIcon, Save,
  MessagesSquare, Flag, UsersRound, Send, LogIn, Upload, type LucideIcon,
} from "lucide-react";
import {
  alumniApi, signOut,
  type AlumniAdmin, type AlumniEvent, type AlumniBusinessReferral,
  type AlumniNews, type AlumniSpotlight, type AlumniBenefit, type AlumniCard,
  type AlumniHomeContent, type AlumniHomeWhatsNewItem,
  type AlumniReport, type AlumniCommunity, type AlumniThread,
  type AlumniLoginEvent,
} from "@/lib/api";
import { useMyPermissions } from "@/lib/permissions";

const EVENT_TYPES = [
  "meetup", "webinar", "workshop", "networking", "gathering",
  "awards", "concert", "kids_day", "sports_day",
];
// Referrals and in-app applications don't need a tab — they flow straight into
// the Talent Acquisition pipeline. This strip just reminds admins where to look.
const PIPELINE_NOTES = [
  { icon: GitBranch, title: "Referrals → pipeline",
    note: "App referrals show as candidates (source “Referral”) in the job’s TA pipeline." },
  { icon: FileText, title: "Applications → pipeline",
    note: "In-app applications use the TA form and appear in the pipeline (source “Alumni App”)." },
];

export default function AlumniAdminPage() {
  const router = useRouter();
  const { data: perms, isLoading: permsLoading } = useMyPermissions();
  const allowed = !!perms?.alumni_admin;

  React.useEffect(() => {
    if (!permsLoading && perms && !allowed) router.replace("/hub");
  }, [permsLoading, perms, allowed, router]);

  if (permsLoading || !perms || !allowed) {
    return (
      <main className="flex h-[100svh] w-full items-center justify-center bg-[#140210] text-white/70">
        <Loader2 className="h-6 w-6 animate-spin" />
      </main>
    );
  }
  return <Console onSignOut={() => { signOut(); router.replace("/login"); }} onHome={() => router.push("/hub")} />;
}

type TabKey =
  | "admins" | "events" | "news" | "spotlight" | "benefits" | "card" | "home"
  | "community" | "messages" | "business" | "logs";

// Single source of truth for the nav rail, the mobile fallback and each panel's
// heading. `label` is the full, un-truncated name; `desc` is the one-line,
// plain-language explanation shown under the heading.
const NAV: { key: TabKey; label: string; icon: LucideIcon; desc: string }[] = [
  { key: "admins", label: "App admins", icon: ShieldCheck,
    desc: "Add or remove the people who can open this console and run the app." },
  { key: "events", label: "Events", icon: CalendarDays,
    desc: "Create and publish the events and webinars members see in the app." },
  { key: "news", label: "News", icon: Newspaper,
    desc: "Publish alumni news. Featured articles surface on the app home." },
  { key: "spotlight", label: "Spotlight", icon: Star,
    desc: "Feature an alumnus. The most recent story is the app’s current spotlight." },
  { key: "benefits", label: "Benefits", icon: Gift,
    desc: "Publish partner discounts members redeem in the app." },
  { key: "card", label: "Membership cards", icon: CreditCard,
    desc: "Review issued cards; suspend or revoke one to block partner redemptions." },
  { key: "home", label: "Home screen", icon: HomeIcon,
    desc: "Edit the hero, welcome and “what’s new” blocks on the app home." },
  { key: "community", label: "Community", icon: Flag,
    desc: "Moderate reported content and manage the member communities." },
  { key: "messages", label: "Messages", icon: MessagesSquare,
    desc: "Read and reply to the messages members send the admin team." },
  { key: "business", label: "Business referrals", icon: Building2,
    desc: "Review the “refer a business” leads members submit in the app." },
  { key: "logs", label: "App sign-ins", icon: LogIn,
    desc: "See who has signed in to the mobile app, and when." },
];

function Console({ onSignOut, onHome }: { onSignOut: () => void; onHome: () => void }) {
  const [tab, setTab] = React.useState<TabKey>("admins");
  const meta = NAV.find((n) => n.key === tab)!;
  return (
    <main className="min-h-[100svh] w-full bg-[#140210] text-white"
      style={{ background: "radial-gradient(120% 110% at 50% 0%, rgba(90,2,78,0.55), #140210 60%)" }}>
      <header className="flex items-center justify-between px-5 py-4 sm:px-8">
        <button onClick={onHome}
          className="inline-flex items-center gap-2 text-sm font-medium text-white/70 transition-colors hover:text-white">
          <ArrowLeft className="h-4 w-4" /> Nucleus home
        </button>
        <button onClick={onSignOut}
          className="inline-flex items-center gap-2 rounded-full border border-white/20 bg-white/10 px-4 py-2 text-sm font-semibold text-white/90 transition-colors hover:bg-white/20 hover:text-white">
          <LogOut className="h-4 w-4" /> Sign out
        </button>
      </header>

      <div className="mx-auto w-full max-w-6xl px-5 pb-16 sm:px-8">
        <div className="mt-2 flex items-center gap-4">
          <span className="flex h-14 w-14 shrink-0 items-center justify-center rounded-2xl text-white"
            style={{ backgroundImage: "linear-gradient(135deg, #FB923C 0%, #DB2777 100%)",
                     boxShadow: "0 8px 22px -8px rgba(219,39,119,0.6)" }}>
            <Users className="h-7 w-7" />
          </span>
          <div>
            <h1 className="text-2xl font-extrabold tracking-tight sm:text-3xl">Alumni App Admin</h1>
            <p className="mt-0.5 text-sm text-white/55">JazzWorld Connect — run the alumni app.</p>
          </div>
        </div>

        {/* Two columns on desktop: content on the left, nav rail on the right. */}
        <div className="mt-6 flex flex-col gap-6 lg:flex-row lg:items-start lg:gap-8">
          {/* ── Content panel ───────────────────────────────────────────── */}
          <div className="min-w-0 flex-1">
            {/* Mobile / narrow fallback: a horizontal, scrollable chip row so
                every tab stays reachable below the lg breakpoint. */}
            <div className="-mx-5 mb-5 flex gap-1.5 overflow-x-auto px-5 pb-1 lg:hidden"
              role="tablist" aria-label="Alumni admin sections">
              {NAV.map(({ key, label, icon: Icon }) => (
                <button key={key} onClick={() => setTab(key)} role="tab" aria-selected={tab === key}
                  className={`inline-flex shrink-0 items-center gap-1.5 rounded-full px-3.5 py-2 text-[13px] font-semibold transition-colors ${
                    tab === key ? "text-white" : "border border-white/12 bg-white/[0.04] text-white/60 hover:text-white"}`}
                  style={tab === key ? { backgroundImage: "linear-gradient(135deg, #FB923C 0%, #DB2777 100%)" } : undefined}>
                  <Icon className="h-4 w-4 shrink-0" /> {label}
                </button>
              ))}
            </div>

            <div className="flex items-start gap-3">
              <span className="mt-0.5 flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-white/[0.07] text-rose-200/90">
                <meta.icon className="h-5 w-5" />
              </span>
              <div>
                <h2 className="text-xl font-bold tracking-tight sm:text-2xl">{meta.label}</h2>
                <p className="mt-0.5 text-sm text-white/55">{meta.desc}</p>
              </div>
            </div>

            {tab === "admins" ? <AdminsTab /> :
             tab === "events" ? <EventsTab /> :
             tab === "news" ? <NewsTab /> :
             tab === "spotlight" ? <SpotlightTab /> :
             tab === "benefits" ? <BenefitsTab /> :
             tab === "card" ? <CardTab /> :
             tab === "home" ? <HomeTab /> :
             tab === "community" ? <CommunityTab /> :
             tab === "messages" ? <MessagesTab /> :
             tab === "logs" ? <LogsTab /> :
             <BusinessTab />}

            <section className="mt-6">
              <h2 className="text-sm font-semibold uppercase tracking-wide text-white/45">Flows into Talent Acquisition</h2>
              <div className="mt-3 grid gap-3 sm:grid-cols-2">
                {PIPELINE_NOTES.map((r) => (
                  <div key={r.title} className="flex items-start gap-3 rounded-2xl border border-white/10 bg-white/[0.03] p-4">
                    <span className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-white/[0.07] text-white/70">
                      <r.icon className="h-5 w-5" />
                    </span>
                    <div>
                      <div className="text-[15px] font-semibold">{r.title}</div>
                      <p className="mt-0.5 text-xs leading-relaxed text-white/45">{r.note}</p>
                    </div>
                  </div>
                ))}
              </div>
            </section>
          </div>

          {/* ── Right nav rail (desktop) ────────────────────────────────── */}
          <nav aria-label="Alumni admin sections"
            className="hidden shrink-0 lg:block lg:w-[260px]">
            <div className="sticky top-4 space-y-1 rounded-2xl border border-white/10 bg-white/[0.04] p-2">
              {NAV.map(({ key, label, icon: Icon }) => {
                const active = tab === key;
                return (
                  <button key={key} onClick={() => setTab(key)} aria-current={active ? "page" : undefined}
                    className={`flex w-full items-center gap-3 rounded-xl px-3.5 py-2.5 text-left text-sm font-semibold transition-colors ${
                      active ? "text-white shadow-lg" : "text-white/55 hover:bg-white/[0.07] hover:text-white"}`}
                    style={active ? { backgroundImage: "linear-gradient(135deg, #FB923C 0%, #DB2777 100%)",
                                      boxShadow: "0 8px 22px -10px rgba(219,39,119,0.6)" } : undefined}>
                    <Icon className="h-4 w-4 shrink-0" /> {label}
                  </button>
                );
              })}
            </div>
          </nav>
        </div>
      </div>
    </main>
  );
}

/* ── App admins ─────────────────────────────────────────────────────────── */
function AdminsTab() {
  const qc = useQueryClient();
  const [email, setEmail] = React.useState("");
  const { data, isLoading } = useQuery({
    queryKey: ["alumni-admins"], queryFn: () => alumniApi.admins(), staleTime: 15_000,
  });
  const admins: AlumniAdmin[] = data?.admins ?? [];

  const add = useMutation({
    mutationFn: (e: string) => alumniApi.addAdmin(e),
    onSuccess: (a) => { setEmail(""); toast.success(`${a.email} is now an Alumni App admin`);
      qc.invalidateQueries({ queryKey: ["alumni-admins"] }); },
    onError: (e: any) => toast.error(detail(e) || "Couldn't add that admin."),
  });
  const remove = useMutation({
    mutationFn: (e: string) => alumniApi.removeAdmin(e),
    onSuccess: (r) => { toast.success(`${r.removed} is no longer an admin`);
      qc.invalidateQueries({ queryKey: ["alumni-admins"] }); },
    onError: (e: any) => toast.error(detail(e) || "Couldn't remove that admin."),
  });

  return (
    <section className="mt-5 rounded-2xl border border-white/12 bg-white/[0.05] p-5 shadow-lg backdrop-blur sm:p-6">
      <p className="text-sm text-white/55">Changes sync across Nucleus instantly.</p>
      <form onSubmit={(ev) => { ev.preventDefault(); const e = email.trim().toLowerCase(); if (e) add.mutate(e); }}
        className="mt-4 flex flex-col gap-2 sm:flex-row">
        <input type="email" value={email} onChange={(e) => setEmail(e.target.value)}
          placeholder="name@jazz.com.pk" aria-label="New admin email"
          className="min-w-0 flex-1 rounded-xl border border-white/15 bg-white/[0.06] px-4 py-2.5 text-[15px] text-white placeholder:text-white/40 outline-none transition-colors focus:border-rose-300/50 focus:bg-white/[0.09]" />
        <button type="submit" disabled={!email.trim() || add.isPending}
          className="inline-flex shrink-0 items-center justify-center gap-2 rounded-xl px-5 py-2.5 text-sm font-semibold text-white shadow-lg transition-transform enabled:hover:scale-[1.02] disabled:opacity-40"
          style={{ backgroundImage: "linear-gradient(135deg, #FB923C 0%, #DB2777 100%)" }}>
          {add.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Plus className="h-4 w-4" />} Add admin
        </button>
      </form>

      <ul className="mt-5 divide-y divide-white/10">
        {isLoading && <li className="flex items-center gap-2 py-3 text-sm text-white/50"><Loader2 className="h-4 w-4 animate-spin" /> Loading admins…</li>}
        {!isLoading && admins.map((a) => (
          <li key={a.email} className="flex items-center justify-between gap-3 py-3">
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <span className="truncate text-[15px] font-medium">{a.email}</span>
                {a.seed && <span className="shrink-0 rounded-full bg-white/10 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-white/60">Built-in</span>}
              </div>
              {a.added_by && <div className="mt-0.5 truncate text-xs text-white/40">Added by {a.added_by}{a.added_at ? ` · ${new Date(a.added_at).toLocaleDateString()}` : ""}</div>}
            </div>
            {a.seed ? <span className="shrink-0 text-xs text-white/30">Can&apos;t remove</span> : (
              <button onClick={() => remove.mutate(a.email)} disabled={remove.isPending} aria-label={`Remove ${a.email}`}
                className="shrink-0 rounded-lg p-2 text-white/50 transition-colors hover:bg-rose-500/15 hover:text-rose-300 disabled:opacity-40">
                <Trash2 className="h-4 w-4" />
              </button>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}

/* ── Events ─────────────────────────────────────────────────────────────── */
const EMPTY_EVENT = {
  title: "", event_type: "meetup", start_at: "", end_at: "", is_online: false,
  venue: "", city: "", join_url: "", organizer: "JazzWorld", capacity: "", tags: "", description: "",
};
function EventsTab() {
  const qc = useQueryClient();
  const [form, setForm] = React.useState({ ...EMPTY_EVENT });
  const set = (k: keyof typeof form, v: any) => setForm((f) => ({ ...f, [k]: v }));

  const { data, isLoading } = useQuery({
    queryKey: ["alumni-events"], queryFn: () => alumniApi.events(), staleTime: 15_000,
  });
  const events: AlumniEvent[] = data?.events ?? [];

  const create = useMutation({
    mutationFn: () => alumniApi.createEvent({
      title: form.title.trim(),
      event_type: form.event_type,
      start_at: toIso(form.start_at),
      end_at: form.end_at ? toIso(form.end_at) : "",
      is_online: form.is_online,
      venue: form.is_online ? "" : form.venue.trim(),
      city: form.is_online ? "" : form.city.trim(),
      join_url: form.is_online ? form.join_url.trim() : "",
      organizer: form.organizer.trim(),
      capacity: form.capacity ? Number(form.capacity) : null,
      tags: form.tags.split(",").map((t) => t.trim()).filter(Boolean),
      description: form.description.trim(),
    }),
    onSuccess: (e) => { setForm({ ...EMPTY_EVENT }); toast.success(`Published “${e.title}”`);
      qc.invalidateQueries({ queryKey: ["alumni-events"] }); },
    onError: (e: any) => toast.error(detail(e) || "Couldn't publish that event."),
  });
  const remove = useMutation({
    mutationFn: (id: string) => alumniApi.deleteEvent(id),
    onSuccess: () => { toast.success("Event removed"); qc.invalidateQueries({ queryKey: ["alumni-events"] }); },
    onError: (e: any) => toast.error(detail(e) || "Couldn't remove that event."),
  });

  const canSubmit = form.title.trim() && form.start_at && !create.isPending;

  return (
    <section className="mt-5 rounded-2xl border border-white/12 bg-white/[0.05] p-5 shadow-lg backdrop-blur sm:p-6">
      <p className="text-sm text-white/55">Published events appear in the app under Upcoming.</p>

      <form onSubmit={(ev) => { ev.preventDefault(); if (canSubmit) create.mutate(); }} className="mt-4 space-y-3">
        <Field label="Title">
          <input value={form.title} onChange={(e) => set("title", e.target.value)} placeholder="Alumni networking evening" className={inputCls} />
        </Field>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Type">
            <select value={form.event_type} onChange={(e) => set("event_type", e.target.value)} className={inputCls}>
              {EVENT_TYPES.map((t) => <option key={t} value={t} className="bg-[#2a0a26]">{t.replace("_", " ")}</option>)}
            </select>
          </Field>
          <Field label="Organizer">
            <input value={form.organizer} onChange={(e) => set("organizer", e.target.value)} className={inputCls} />
          </Field>
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Starts"><input type="datetime-local" value={form.start_at} onChange={(e) => set("start_at", e.target.value)} className={inputCls} /></Field>
          <Field label="Ends (optional)"><input type="datetime-local" value={form.end_at} onChange={(e) => set("end_at", e.target.value)} className={inputCls} /></Field>
        </div>
        <label className="flex items-center gap-2 text-sm text-white/70">
          <input type="checkbox" checked={form.is_online} onChange={(e) => set("is_online", e.target.checked)} className="h-4 w-4 accent-pink-500" />
          Online event
        </label>
        {form.is_online ? (
          <Field label="Join URL"><input value={form.join_url} onChange={(e) => set("join_url", e.target.value)} placeholder="https://…" className={inputCls} /></Field>
        ) : (
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Venue"><input value={form.venue} onChange={(e) => set("venue", e.target.value)} className={inputCls} /></Field>
            <Field label="City"><input value={form.city} onChange={(e) => set("city", e.target.value)} className={inputCls} /></Field>
          </div>
        )}
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Capacity (optional)"><input type="number" min={0} value={form.capacity} onChange={(e) => set("capacity", e.target.value)} className={inputCls} /></Field>
          <Field label="Tags (comma-separated)"><input value={form.tags} onChange={(e) => set("tags", e.target.value)} placeholder="networking, alumni" className={inputCls} /></Field>
        </div>
        <Field label="Description"><textarea value={form.description} onChange={(e) => set("description", e.target.value)} rows={3} className={inputCls} /></Field>
        <button type="submit" disabled={!canSubmit}
          className="inline-flex items-center justify-center gap-2 rounded-xl px-5 py-2.5 text-sm font-semibold text-white shadow-lg transition-transform enabled:hover:scale-[1.02] disabled:opacity-40"
          style={{ backgroundImage: "linear-gradient(135deg, #FB923C 0%, #DB2777 100%)" }}>
          {create.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Plus className="h-4 w-4" />} Publish event
        </button>
      </form>

      <h3 className="mt-7 text-sm font-semibold uppercase tracking-wide text-white/45">Published</h3>
      <ul className="mt-3 divide-y divide-white/10">
        {isLoading && <li className="flex items-center gap-2 py-3 text-sm text-white/50"><Loader2 className="h-4 w-4 animate-spin" /> Loading events…</li>}
        {!isLoading && events.length === 0 && <li className="py-3 text-sm text-white/40">No events yet.</li>}
        {!isLoading && events.map((e) => (
          <li key={e.event_id} className="flex items-center justify-between gap-3 py-3">
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <span className="truncate text-[15px] font-medium">{e.title}</span>
                <span className="shrink-0 rounded-full bg-white/10 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-white/55">{(e.event_type || "").replace("_", " ")}</span>
              </div>
              <div className="mt-0.5 flex items-center gap-2 truncate text-xs text-white/45">
                <CalendarDays className="h-3.5 w-3.5 shrink-0" /> {fmtDate(e.start_at)}
                <span className="opacity-40">·</span>
                {e.is_online ? <><Video className="h-3.5 w-3.5 shrink-0" /> Online</> : <><MapPin className="h-3.5 w-3.5 shrink-0" /> {[e.venue, e.city].filter(Boolean).join(", ") || "In person"}</>}
              </div>
            </div>
            <button onClick={() => remove.mutate(e.event_id)} disabled={remove.isPending} aria-label={`Delete ${e.title}`}
              className="shrink-0 rounded-lg p-2 text-white/50 transition-colors hover:bg-rose-500/15 hover:text-rose-300 disabled:opacity-40">
              <Trash2 className="h-4 w-4" />
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}

/* ── News ───────────────────────────────────────────────────────────────── */
const NEWS_CATEGORIES = [
  "company", "achievement", "promotion", "leadership", "community", "success_story",
];
const EMPTY_NEWS = {
  title: "", category: "company", summary: "", body: "", author: "JazzWorld",
  image_url: "", tags: "", read_minutes: "", is_featured: false, published_at: "",
};
function NewsTab() {
  const qc = useQueryClient();
  const [form, setForm] = React.useState({ ...EMPTY_NEWS });
  const set = (k: keyof typeof form, v: any) => setForm((f) => ({ ...f, [k]: v }));

  const { data, isLoading } = useQuery({
    queryKey: ["alumni-news"], queryFn: () => alumniApi.news(), staleTime: 15_000,
  });
  const rows: AlumniNews[] = data?.news ?? [];

  const create = useMutation({
    mutationFn: () => alumniApi.createNews({
      title: form.title.trim(),
      category: form.category,
      summary: form.summary.trim(),
      body: form.body.trim(),
      author: form.author.trim(),
      image_url: form.image_url.trim(),
      tags: form.tags.split(",").map((t) => t.trim()).filter(Boolean),
      read_minutes: form.read_minutes ? Number(form.read_minutes) : 0,
      is_featured: form.is_featured,
      published_at: form.published_at ? toIso(form.published_at) : "",
    }),
    onSuccess: (n) => { setForm({ ...EMPTY_NEWS }); toast.success(`Published “${n.title}”`);
      qc.invalidateQueries({ queryKey: ["alumni-news"] }); },
    onError: (e: any) => toast.error(detail(e) || "Couldn't publish that article."),
  });
  const remove = useMutation({
    mutationFn: (id: string) => alumniApi.deleteNews(id),
    onSuccess: () => { toast.success("Article removed"); qc.invalidateQueries({ queryKey: ["alumni-news"] }); },
    onError: (e: any) => toast.error(detail(e) || "Couldn't remove that article."),
  });

  const canSubmit = form.title.trim() && !create.isPending;

  return (
    <section className="mt-5 rounded-2xl border border-white/12 bg-white/[0.05] p-5 shadow-lg backdrop-blur sm:p-6">
      <form onSubmit={(ev) => { ev.preventDefault(); if (canSubmit) create.mutate(); }} className="mt-4 space-y-3">
        <Field label="Title">
          <input value={form.title} onChange={(e) => set("title", e.target.value)} placeholder="Jazz alumni raise $2M seed round" className={inputCls} />
        </Field>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Category">
            <select value={form.category} onChange={(e) => set("category", e.target.value)} className={inputCls}>
              {NEWS_CATEGORIES.map((c) => <option key={c} value={c} className="bg-[#2a0a26]">{c.replace("_", " ")}</option>)}
            </select>
          </Field>
          <Field label="Author"><input value={form.author} onChange={(e) => set("author", e.target.value)} className={inputCls} /></Field>
        </div>
        <Field label="Summary"><textarea value={form.summary} onChange={(e) => set("summary", e.target.value)} rows={2} className={inputCls} /></Field>
        <Field label="Body"><textarea value={form.body} onChange={(e) => set("body", e.target.value)} rows={4} className={inputCls} /></Field>
        <div className="grid gap-3 sm:grid-cols-2">
          <ImageField label="Cover image" value={form.image_url} onChange={(v) => set("image_url", v)} />
          <Field label="Read minutes"><input type="number" min={0} value={form.read_minutes} onChange={(e) => set("read_minutes", e.target.value)} className={inputCls} /></Field>
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Tags (comma-separated)"><input value={form.tags} onChange={(e) => set("tags", e.target.value)} placeholder="funding, startup" className={inputCls} /></Field>
          <Field label="Published at (optional)"><input type="datetime-local" value={form.published_at} onChange={(e) => set("published_at", e.target.value)} className={inputCls} /></Field>
        </div>
        <label className="flex items-center gap-2 text-sm text-white/70">
          <input type="checkbox" checked={form.is_featured} onChange={(e) => set("is_featured", e.target.checked)} className="h-4 w-4 accent-pink-500" />
          Featured article
        </label>
        <button type="submit" disabled={!canSubmit}
          className="inline-flex items-center justify-center gap-2 rounded-xl px-5 py-2.5 text-sm font-semibold text-white shadow-lg transition-transform enabled:hover:scale-[1.02] disabled:opacity-40"
          style={{ backgroundImage: "linear-gradient(135deg, #FB923C 0%, #DB2777 100%)" }}>
          {create.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Plus className="h-4 w-4" />} Publish article
        </button>
      </form>

      <h3 className="mt-7 text-sm font-semibold uppercase tracking-wide text-white/45">Published</h3>
      <ul className="mt-3 divide-y divide-white/10">
        {isLoading && <li className="flex items-center gap-2 py-3 text-sm text-white/50"><Loader2 className="h-4 w-4 animate-spin" /> Loading news…</li>}
        {!isLoading && rows.length === 0 && <li className="py-3 text-sm text-white/40">No articles yet.</li>}
        {!isLoading && rows.map((n) => (
          <li key={n.news_id} className="flex items-center justify-between gap-3 py-3">
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <span className="truncate text-[15px] font-medium">{n.title}</span>
                <span className="shrink-0 rounded-full bg-white/10 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-white/55">{(n.category || "").replace("_", " ")}</span>
                {n.is_featured && <Star className="h-3.5 w-3.5 shrink-0 text-amber-300" />}
              </div>
              <div className="mt-0.5 truncate text-xs text-white/45">{n.author || "JazzWorld"} · {fmtDate(n.published_at)}</div>
            </div>
            <button onClick={() => remove.mutate(n.news_id)} disabled={remove.isPending} aria-label={`Delete ${n.title}`}
              className="shrink-0 rounded-lg p-2 text-white/50 transition-colors hover:bg-rose-500/15 hover:text-rose-300 disabled:opacity-40">
              <Trash2 className="h-4 w-4" />
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}

/* ── Spotlight ──────────────────────────────────────────────────────────── */
const EMPTY_SPOTLIGHT = {
  name: "", alumni_id: "", previous_jazz_role: "", current_role: "", current_company: "",
  headline: "", journey: "", photo_url: "", achievements: "", period_label: "", published_at: "",
};
function SpotlightTab() {
  const qc = useQueryClient();
  const [form, setForm] = React.useState({ ...EMPTY_SPOTLIGHT });
  const set = (k: keyof typeof form, v: any) => setForm((f) => ({ ...f, [k]: v }));

  const { data, isLoading } = useQuery({
    queryKey: ["alumni-spotlight"], queryFn: () => alumniApi.spotlight(), staleTime: 15_000,
  });
  const rows: AlumniSpotlight[] = data?.spotlight ?? [];

  const create = useMutation({
    mutationFn: () => alumniApi.createSpotlight({
      name: form.name.trim(),
      alumni_id: form.alumni_id.trim(),
      previous_jazz_role: form.previous_jazz_role.trim(),
      current_role: form.current_role.trim(),
      current_company: form.current_company.trim(),
      headline: form.headline.trim(),
      journey: form.journey.trim(),
      photo_url: form.photo_url.trim(),
      achievements: form.achievements.split(",").map((t) => t.trim()).filter(Boolean),
      period_label: form.period_label.trim(),
      published_at: form.published_at ? toIso(form.published_at) : "",
    }),
    onSuccess: (s) => { setForm({ ...EMPTY_SPOTLIGHT }); toast.success(`Published “${s.name}”`);
      qc.invalidateQueries({ queryKey: ["alumni-spotlight"] }); },
    onError: (e: any) => toast.error(detail(e) || "Couldn't publish that story."),
  });
  const remove = useMutation({
    mutationFn: (id: string) => alumniApi.deleteSpotlight(id),
    onSuccess: () => { toast.success("Story removed"); qc.invalidateQueries({ queryKey: ["alumni-spotlight"] }); },
    onError: (e: any) => toast.error(detail(e) || "Couldn't remove that story."),
  });

  const canSubmit = form.name.trim() && !create.isPending;

  return (
    <section className="mt-5 rounded-2xl border border-white/12 bg-white/[0.05] p-5 shadow-lg backdrop-blur sm:p-6">
      <form onSubmit={(ev) => { ev.preventDefault(); if (canSubmit) create.mutate(); }} className="mt-4 space-y-3">
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Name"><input value={form.name} onChange={(e) => set("name", e.target.value)} placeholder="Ayesha Khan" className={inputCls} /></Field>
          <Field label="Alumni ID (optional)"><input value={form.alumni_id} onChange={(e) => set("alumni_id", e.target.value)} className={inputCls} /></Field>
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Previous Jazz role"><input value={form.previous_jazz_role} onChange={(e) => set("previous_jazz_role", e.target.value)} className={inputCls} /></Field>
          <Field label="Period label (optional)"><input value={form.period_label} onChange={(e) => set("period_label", e.target.value)} placeholder="This month" className={inputCls} /></Field>
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Current role"><input value={form.current_role} onChange={(e) => set("current_role", e.target.value)} className={inputCls} /></Field>
          <Field label="Current company"><input value={form.current_company} onChange={(e) => set("current_company", e.target.value)} className={inputCls} /></Field>
        </div>
        <Field label="Headline"><input value={form.headline} onChange={(e) => set("headline", e.target.value)} className={inputCls} /></Field>
        <Field label="Journey"><textarea value={form.journey} onChange={(e) => set("journey", e.target.value)} rows={4} className={inputCls} /></Field>
        <div className="grid gap-3 sm:grid-cols-2">
          <ImageField label="Photo" value={form.photo_url} onChange={(v) => set("photo_url", v)} />
          <Field label="Published at (optional)"><input type="datetime-local" value={form.published_at} onChange={(e) => set("published_at", e.target.value)} className={inputCls} /></Field>
        </div>
        <Field label="Achievements (comma-separated)"><input value={form.achievements} onChange={(e) => set("achievements", e.target.value)} placeholder="Forbes 30U30, IPO 2025" className={inputCls} /></Field>
        <button type="submit" disabled={!canSubmit}
          className="inline-flex items-center justify-center gap-2 rounded-xl px-5 py-2.5 text-sm font-semibold text-white shadow-lg transition-transform enabled:hover:scale-[1.02] disabled:opacity-40"
          style={{ backgroundImage: "linear-gradient(135deg, #FB923C 0%, #DB2777 100%)" }}>
          {create.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Plus className="h-4 w-4" />} Publish spotlight
        </button>
      </form>

      <h3 className="mt-7 text-sm font-semibold uppercase tracking-wide text-white/45">Published</h3>
      <ul className="mt-3 divide-y divide-white/10">
        {isLoading && <li className="flex items-center gap-2 py-3 text-sm text-white/50"><Loader2 className="h-4 w-4 animate-spin" /> Loading stories…</li>}
        {!isLoading && rows.length === 0 && <li className="py-3 text-sm text-white/40">No spotlight stories yet.</li>}
        {!isLoading && rows.map((s, i) => (
          <li key={s.spotlight_id} className="flex items-center justify-between gap-3 py-3">
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <span className="truncate text-[15px] font-medium">{s.name}</span>
                {i === 0 && <span className="shrink-0 rounded-full bg-amber-400/15 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-amber-200">Current</span>}
              </div>
              <div className="mt-0.5 truncate text-xs text-white/45">{[s.current_role, s.current_company].filter(Boolean).join(" · ")} · {fmtDate(s.published_at)}</div>
            </div>
            <button onClick={() => remove.mutate(s.spotlight_id)} disabled={remove.isPending} aria-label={`Delete ${s.name}`}
              className="shrink-0 rounded-lg p-2 text-white/50 transition-colors hover:bg-rose-500/15 hover:text-rose-300 disabled:opacity-40">
              <Trash2 className="h-4 w-4" />
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}

/* ── Benefits ───────────────────────────────────────────────────────────── */
const BENEFIT_CATEGORIES = [
  "telecom", "health", "dining", "travel", "education", "lifestyle", "finance",
];
const EMPTY_BENEFIT = {
  brand: "", title: "", category: "lifestyle", discount_label: "", description: "",
  expires_at: "", logo_url: "", brand_color_hex: "", coupon_code: "", terms: "",
  redeem_url: "", redemptions_left: "", is_featured: false,
};
function BenefitsTab() {
  const qc = useQueryClient();
  const [form, setForm] = React.useState({ ...EMPTY_BENEFIT });
  const set = (k: keyof typeof form, v: any) => setForm((f) => ({ ...f, [k]: v }));

  const { data, isLoading } = useQuery({
    queryKey: ["alumni-benefits"], queryFn: () => alumniApi.benefits(), staleTime: 15_000,
  });
  const rows: AlumniBenefit[] = data?.benefits ?? [];

  const create = useMutation({
    mutationFn: () => alumniApi.createBenefit({
      brand: form.brand.trim(),
      title: form.title.trim(),
      category: form.category,
      discount_label: form.discount_label.trim(),
      description: form.description.trim(),
      expires_at: form.expires_at ? toIso(form.expires_at) : "",
      logo_url: form.logo_url.trim(),
      brand_color_hex: form.brand_color_hex.trim(),
      coupon_code: form.coupon_code.trim(),
      terms: form.terms.trim(),
      redeem_url: form.redeem_url.trim(),
      redemptions_left: form.redemptions_left ? Number(form.redemptions_left) : null,
      is_featured: form.is_featured,
    }),
    onSuccess: (b) => { setForm({ ...EMPTY_BENEFIT }); toast.success(`Published “${b.title}”`);
      qc.invalidateQueries({ queryKey: ["alumni-benefits"] }); },
    onError: (e: any) => toast.error(detail(e) || "Couldn't publish that benefit."),
  });
  const remove = useMutation({
    mutationFn: (id: string) => alumniApi.deleteBenefit(id),
    onSuccess: () => { toast.success("Benefit removed"); qc.invalidateQueries({ queryKey: ["alumni-benefits"] }); },
    onError: (e: any) => toast.error(detail(e) || "Couldn't remove that benefit."),
  });

  const canSubmit = form.brand.trim() && form.title.trim() && !create.isPending;

  return (
    <section className="mt-5 rounded-2xl border border-white/12 bg-white/[0.05] p-5 shadow-lg backdrop-blur sm:p-6">
      <form onSubmit={(ev) => { ev.preventDefault(); if (canSubmit) create.mutate(); }} className="mt-4 space-y-3">
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Brand"><input value={form.brand} onChange={(e) => set("brand", e.target.value)} placeholder="Careem" className={inputCls} /></Field>
          <Field label="Category">
            <select value={form.category} onChange={(e) => set("category", e.target.value)} className={inputCls}>
              {BENEFIT_CATEGORIES.map((c) => <option key={c} value={c} className="bg-[#2a0a26]">{c}</option>)}
            </select>
          </Field>
        </div>
        <Field label="Title"><input value={form.title} onChange={(e) => set("title", e.target.value)} placeholder="20% off your next 5 rides" className={inputCls} /></Field>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Discount label"><input value={form.discount_label} onChange={(e) => set("discount_label", e.target.value)} placeholder="20% OFF" className={inputCls} /></Field>
          <Field label="Coupon code"><input value={form.coupon_code} onChange={(e) => set("coupon_code", e.target.value)} placeholder="JAZZ20" className={inputCls} /></Field>
        </div>
        <Field label="Description"><textarea value={form.description} onChange={(e) => set("description", e.target.value)} rows={2} className={inputCls} /></Field>
        <Field label="Terms"><textarea value={form.terms} onChange={(e) => set("terms", e.target.value)} rows={2} className={inputCls} /></Field>
        <div className="grid gap-3 sm:grid-cols-2">
          <ImageField label="Brand logo" value={form.logo_url} onChange={(v) => set("logo_url", v)} />
          <Field label="Redeem URL"><input value={form.redeem_url} onChange={(e) => set("redeem_url", e.target.value)} placeholder="https://…" className={inputCls} /></Field>
        </div>
        <div className="grid gap-3 sm:grid-cols-3">
          <Field label="Brand colour (hex)"><input value={form.brand_color_hex} onChange={(e) => set("brand_color_hex", e.target.value)} placeholder="#00B37E" className={inputCls} /></Field>
          <Field label="Expires at (optional)"><input type="datetime-local" value={form.expires_at} onChange={(e) => set("expires_at", e.target.value)} className={inputCls} /></Field>
          <Field label="Redemptions left"><input type="number" min={0} value={form.redemptions_left} onChange={(e) => set("redemptions_left", e.target.value)} placeholder="∞" className={inputCls} /></Field>
        </div>
        <label className="flex items-center gap-2 text-sm text-white/70">
          <input type="checkbox" checked={form.is_featured} onChange={(e) => set("is_featured", e.target.checked)} className="h-4 w-4 accent-pink-500" />
          Featured benefit
        </label>
        <button type="submit" disabled={!canSubmit}
          className="inline-flex items-center justify-center gap-2 rounded-xl px-5 py-2.5 text-sm font-semibold text-white shadow-lg transition-transform enabled:hover:scale-[1.02] disabled:opacity-40"
          style={{ backgroundImage: "linear-gradient(135deg, #FB923C 0%, #DB2777 100%)" }}>
          {create.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Plus className="h-4 w-4" />} Publish benefit
        </button>
      </form>

      <h3 className="mt-7 text-sm font-semibold uppercase tracking-wide text-white/45">Published</h3>
      <ul className="mt-3 divide-y divide-white/10">
        {isLoading && <li className="flex items-center gap-2 py-3 text-sm text-white/50"><Loader2 className="h-4 w-4 animate-spin" /> Loading benefits…</li>}
        {!isLoading && rows.length === 0 && <li className="py-3 text-sm text-white/40">No benefits yet.</li>}
        {!isLoading && rows.map((b) => (
          <li key={b.benefit_id} className="flex items-center justify-between gap-3 py-3">
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <span className="truncate text-[15px] font-medium">{b.brand} — {b.title}</span>
                <span className="shrink-0 rounded-full bg-white/10 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-white/55">{b.category}</span>
                {b.is_featured && <Star className="h-3.5 w-3.5 shrink-0 text-amber-300" />}
              </div>
              <div className="mt-0.5 truncate text-xs text-white/45">
                {b.discount_label || ""}{b.redemptions_left != null ? ` · ${b.redemptions_left} left` : ""}{b.expires_at ? ` · expires ${fmtDate(b.expires_at)}` : ""}
              </div>
            </div>
            <button onClick={() => remove.mutate(b.benefit_id)} disabled={remove.isPending} aria-label={`Delete ${b.title}`}
              className="shrink-0 rounded-lg p-2 text-white/50 transition-colors hover:bg-rose-500/15 hover:text-rose-300 disabled:opacity-40">
              <Trash2 className="h-4 w-4" />
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}

/* ── Card (read-only list + status) ─────────────────────────────────────── */
const CARD_STATUSES = ["active", "suspended", "revoked", "expired"];
function CardTab() {
  const qc = useQueryClient();
  const { data, isLoading } = useQuery({
    queryKey: ["alumni-cards"], queryFn: () => alumniApi.cards(), staleTime: 15_000,
  });
  const rows: AlumniCard[] = data?.cards ?? [];

  const setStatus = useMutation({
    mutationFn: ({ email, status }: { email: string; status: string }) =>
      alumniApi.setCardStatus(email, status),
    onSuccess: (c) => { toast.success(`${c.email} card set to ${c.status}`);
      qc.invalidateQueries({ queryKey: ["alumni-cards"] }); },
    onError: (e: any) => toast.error(detail(e) || "Couldn't update that card."),
  });

  return (
    <section className="mt-5 rounded-2xl border border-white/12 bg-white/[0.05] p-5 shadow-lg backdrop-blur sm:p-6">
      <ul className="mt-4 divide-y divide-white/10">
        {isLoading && <li className="flex items-center gap-2 py-3 text-sm text-white/50"><Loader2 className="h-4 w-4 animate-spin" /> Loading cards…</li>}
        {!isLoading && rows.length === 0 && <li className="py-3 text-sm text-white/40">No cards issued yet.</li>}
        {!isLoading && rows.map((c) => (
          <li key={c.email} className="flex items-center justify-between gap-3 py-3">
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <CreditCard className="h-4 w-4 shrink-0 text-rose-200/70" />
                <span className="truncate text-[15px] font-medium">{c.member_name || c.email}</span>
                <span className="shrink-0 rounded-full bg-white/10 px-2 py-0.5 text-[10px] font-mono uppercase tracking-wide text-white/55">{c.card_number}</span>
              </div>
              <div className="mt-0.5 truncate text-xs text-white/45">
                {c.email}{c.tier ? ` · ${c.tier}` : ""}{c.member_since_year ? ` · since ${c.member_since_year}` : ""}
              </div>
            </div>
            <select
              value={CARD_STATUSES.includes(c.status) ? c.status : "active"}
              onChange={(e) => setStatus.mutate({ email: c.email, status: e.target.value })}
              disabled={setStatus.isPending}
              aria-label={`Status for ${c.email}`}
              className="shrink-0 rounded-lg border border-white/15 bg-white/[0.06] px-2.5 py-1.5 text-xs font-semibold text-white outline-none focus:border-rose-300/50">
              {CARD_STATUSES.map((s) => <option key={s} value={s} className="bg-[#2a0a26]">{s}</option>)}
            </select>
          </li>
        ))}
      </ul>
    </section>
  );
}

/* ── Home content ───────────────────────────────────────────────────────── */
function HomeTab() {
  const qc = useQueryClient();
  const { data, isLoading } = useQuery({
    queryKey: ["alumni-home"], queryFn: () => alumniApi.home(), staleTime: 15_000,
  });

  const [hero, setHero] = React.useState({ title: "", subtitle: "", image_url: "", cta_label: "", cta_route: "" });
  const [welcome, setWelcome] = React.useState({ title: "", body: "" });
  const [whatsNew, setWhatsNew] = React.useState<AlumniHomeWhatsNewItem[]>([]);

  React.useEffect(() => {
    if (!data) return;
    setHero({
      title: data.hero?.title ?? "", subtitle: data.hero?.subtitle ?? "",
      image_url: data.hero?.image_url ?? "", cta_label: data.hero?.cta_label ?? "",
      cta_route: data.hero?.cta_route ?? "",
    });
    setWelcome({ title: data.welcome?.title ?? "", body: data.welcome?.body ?? "" });
    setWhatsNew(data.whats_new?.items ?? []);
  }, [data]);

  const save = useMutation({
    mutationFn: ({ key, payload }: { key: string; payload: any }) => alumniApi.saveHomeBlock(key, payload),
    onSuccess: (r) => { toast.success(`Saved ${r.key.replace("_", " ")}`);
      qc.invalidateQueries({ queryKey: ["alumni-home"] }); },
    onError: (e: any) => toast.error(detail(e) || "Couldn't save that block."),
  });

  const setItem = (i: number, k: keyof AlumniHomeWhatsNewItem, v: string) =>
    setWhatsNew((list) => list.map((it, idx) => idx === i ? { ...it, [k]: v } : it));
  const addItem = () => setWhatsNew((list) => [...list, { title: "", body: "", route: "" }]);
  const removeItem = (i: number) => setWhatsNew((list) => list.filter((_, idx) => idx !== i));

  if (isLoading) {
    return (
      <section className="mt-5 rounded-2xl border border-white/12 bg-white/[0.05] p-6 shadow-lg backdrop-blur">
        <div className="flex items-center gap-2 text-sm text-white/50"><Loader2 className="h-4 w-4 animate-spin" /> Loading home content…</div>
      </section>
    );
  }

  return (
    <div className="mt-5 space-y-5">
      {/* Hero */}
      <section className="rounded-2xl border border-white/12 bg-white/[0.05] p-5 shadow-lg backdrop-blur sm:p-6">
        <h3 className="text-sm font-semibold uppercase tracking-wide text-white/45">Hero banner</h3>
        <div className="mt-3 space-y-3">
          <Field label="Title"><input value={hero.title} onChange={(e) => setHero({ ...hero, title: e.target.value })} className={inputCls} /></Field>
          <Field label="Subtitle"><input value={hero.subtitle} onChange={(e) => setHero({ ...hero, subtitle: e.target.value })} className={inputCls} /></Field>
          <ImageField label="Hero image" value={hero.image_url} onChange={(v) => setHero({ ...hero, image_url: v })} />
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="CTA label"><input value={hero.cta_label} onChange={(e) => setHero({ ...hero, cta_label: e.target.value })} className={inputCls} /></Field>
            <Field label="CTA route"><input value={hero.cta_route} onChange={(e) => setHero({ ...hero, cta_route: e.target.value })} placeholder="/events" className={inputCls} /></Field>
          </div>
        </div>
        <button onClick={() => save.mutate({ key: "hero", payload: hero })} disabled={save.isPending}
          className="mt-4 inline-flex items-center justify-center gap-2 rounded-xl px-5 py-2.5 text-sm font-semibold text-white shadow-lg transition-transform enabled:hover:scale-[1.02] disabled:opacity-40"
          style={{ backgroundImage: "linear-gradient(135deg, #FB923C 0%, #DB2777 100%)" }}>
          {save.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />} Save hero
        </button>
      </section>

      {/* Welcome */}
      <section className="rounded-2xl border border-white/12 bg-white/[0.05] p-5 shadow-lg backdrop-blur sm:p-6">
        <h3 className="text-sm font-semibold uppercase tracking-wide text-white/45">Welcome block</h3>
        <div className="mt-3 space-y-3">
          <Field label="Title"><input value={welcome.title} onChange={(e) => setWelcome({ ...welcome, title: e.target.value })} className={inputCls} /></Field>
          <Field label="Body"><textarea value={welcome.body} onChange={(e) => setWelcome({ ...welcome, body: e.target.value })} rows={3} className={inputCls} /></Field>
        </div>
        <button onClick={() => save.mutate({ key: "welcome", payload: welcome })} disabled={save.isPending}
          className="mt-4 inline-flex items-center justify-center gap-2 rounded-xl px-5 py-2.5 text-sm font-semibold text-white shadow-lg transition-transform enabled:hover:scale-[1.02] disabled:opacity-40"
          style={{ backgroundImage: "linear-gradient(135deg, #FB923C 0%, #DB2777 100%)" }}>
          {save.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />} Save welcome
        </button>
      </section>

      {/* What's new */}
      <section className="rounded-2xl border border-white/12 bg-white/[0.05] p-5 shadow-lg backdrop-blur sm:p-6">
        <div className="flex items-center justify-between">
          <h3 className="text-sm font-semibold uppercase tracking-wide text-white/45">What’s new</h3>
          <button onClick={addItem} className="inline-flex items-center gap-1.5 rounded-lg border border-white/15 bg-white/[0.06] px-3 py-1.5 text-xs font-semibold text-white/80 hover:bg-white/[0.12]">
            <Plus className="h-3.5 w-3.5" /> Add item
          </button>
        </div>
        <div className="mt-3 space-y-3">
          {whatsNew.length === 0 && <p className="text-sm text-white/40">No “what’s new” items.</p>}
          {whatsNew.map((it, i) => (
            <div key={i} className="rounded-xl border border-white/10 bg-white/[0.03] p-3">
              <div className="flex items-start gap-2">
                <div className="min-w-0 flex-1 space-y-2">
                  <input value={it.title} onChange={(e) => setItem(i, "title", e.target.value)} placeholder="Title" className={inputCls} />
                  <textarea value={it.body ?? ""} onChange={(e) => setItem(i, "body", e.target.value)} placeholder="Body" rows={2} className={inputCls} />
                  <input value={it.route ?? ""} onChange={(e) => setItem(i, "route", e.target.value)} placeholder="Route (e.g. /news)" className={inputCls} />
                </div>
                <button onClick={() => removeItem(i)} aria-label="Remove item"
                  className="shrink-0 rounded-lg p-2 text-white/50 transition-colors hover:bg-rose-500/15 hover:text-rose-300">
                  <Trash2 className="h-4 w-4" />
                </button>
              </div>
            </div>
          ))}
        </div>
        <button onClick={() => save.mutate({ key: "whats_new", payload: { items: whatsNew.filter((it) => (it.title || "").trim()) } })} disabled={save.isPending}
          className="mt-4 inline-flex items-center justify-center gap-2 rounded-xl px-5 py-2.5 text-sm font-semibold text-white shadow-lg transition-transform enabled:hover:scale-[1.02] disabled:opacity-40"
          style={{ backgroundImage: "linear-gradient(135deg, #FB923C 0%, #DB2777 100%)" }}>
          {save.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />} Save what’s new
        </button>
      </section>
    </div>
  );
}

/* ── Business referrals ─────────────────────────────────────────────────── */
function BusinessTab() {
  const { data, isLoading } = useQuery({
    queryKey: ["alumni-business"], queryFn: () => alumniApi.businessReferrals(), staleTime: 15_000,
  });
  const rows: AlumniBusinessReferral[] = data?.referrals ?? [];
  return (
    <section className="mt-5 rounded-2xl border border-white/12 bg-white/[0.05] p-5 shadow-lg backdrop-blur sm:p-6">
      <ul className="mt-4 space-y-3">
        {isLoading && <li className="flex items-center gap-2 py-3 text-sm text-white/50"><Loader2 className="h-4 w-4 animate-spin" /> Loading…</li>}
        {!isLoading && rows.length === 0 && <li className="py-3 text-sm text-white/40">No business referrals yet.</li>}
        {!isLoading && rows.map((r) => (
          <li key={r.referral_id} className="rounded-xl border border-white/10 bg-white/[0.03] p-4">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <Building2 className="h-4 w-4 shrink-0 text-rose-200/70" />
                  <span className="truncate text-[15px] font-semibold">{r.company_name}</span>
                  {r.business_line && <span className="shrink-0 rounded-full bg-white/10 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-white/55">{r.business_line.replace(/_/g, " ")}</span>}
                </div>
                <div className="mt-1 text-xs text-white/50">
                  {r.contact_name}{r.contact_email ? ` · ${r.contact_email}` : ""}{r.contact_phone ? ` · ${r.contact_phone}` : ""}
                </div>
                {r.requirement && <p className="mt-2 text-sm leading-relaxed text-white/70">{r.requirement}</p>}
                <div className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-xs text-white/40">
                  {r.city && <span>{r.city}</span>}
                  {r.estimated_seats ? <span>~{r.estimated_seats} seats</span> : null}
                  {r.referrer_name && <span>Referred by {r.referrer_name}</span>}
                  {r.created_at && <span>{new Date(r.created_at).toLocaleDateString()}</span>}
                </div>
              </div>
              <span className="shrink-0 rounded-full bg-white/10 px-2.5 py-1 text-[11px] font-semibold capitalize text-white/70">{r.status?.toLowerCase() || "submitted"}</span>
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}

/* ── Community (moderation + communities) ─────────────────────────────────── */
const COMMUNITY_CATEGORIES = ["industry", "function", "location", "interests"];
const EMPTY_COMMUNITY = {
  name: "", tagline: "", description: "", category: "interests",
  is_featured: false, requires_approval: false, tags: "", rules: "",
};
function CommunityTab() {
  const qc = useQueryClient();
  const reportsQ = useQuery({
    queryKey: ["alumni-community-reports"], queryFn: () => alumniApi.communityReports(), staleTime: 15_000,
  });
  const communitiesQ = useQuery({
    queryKey: ["alumni-communities"], queryFn: () => alumniApi.communities(), staleTime: 15_000,
  });
  const reports: AlumniReport[] = reportsQ.data?.reports ?? [];
  const communities: AlumniCommunity[] = communitiesQ.data?.communities ?? [];

  const [form, setForm] = React.useState({ ...EMPTY_COMMUNITY });
  const set = (k: keyof typeof form, v: any) => setForm((f) => ({ ...f, [k]: v }));

  const delPost = useMutation({
    mutationFn: (id: string) => alumniApi.deleteCommunityPost(id),
    onSuccess: () => { toast.success("Post removed"); qc.invalidateQueries({ queryKey: ["alumni-community-reports"] }); },
    onError: (e: any) => toast.error(detail(e) || "Couldn't remove that post."),
  });
  const delComment = useMutation({
    mutationFn: (id: string) => alumniApi.deleteCommunityComment(id),
    onSuccess: () => { toast.success("Comment removed"); qc.invalidateQueries({ queryKey: ["alumni-community-reports"] }); },
    onError: (e: any) => toast.error(detail(e) || "Couldn't remove that comment."),
  });
  const createC = useMutation({
    mutationFn: () => alumniApi.createCommunity({
      name: form.name.trim(), tagline: form.tagline.trim(), description: form.description.trim(),
      category: form.category, isFeatured: form.is_featured, requiresApproval: form.requires_approval,
      tags: form.tags.split(",").map((t) => t.trim()).filter(Boolean),
      rules: form.rules.split("\n").map((t) => t.trim()).filter(Boolean),
    }),
    onSuccess: () => { setForm({ ...EMPTY_COMMUNITY }); toast.success("Community created");
      qc.invalidateQueries({ queryKey: ["alumni-communities"] }); },
    onError: (e: any) => toast.error(detail(e) || "Couldn't create that community."),
  });
  const delC = useMutation({
    mutationFn: (id: string) => alumniApi.deleteCommunity(id),
    onSuccess: () => { toast.success("Community deleted"); qc.invalidateQueries({ queryKey: ["alumni-communities"] }); },
    onError: (e: any) => toast.error(detail(e) || "Couldn't delete that community."),
  });

  return (
    <section className="mt-5 space-y-6">
      {/* Reports / moderation */}
      <div className="rounded-2xl border border-white/12 bg-white/[0.05] p-5 shadow-lg backdrop-blur sm:p-6">
        <div className="flex items-center gap-2"><Flag className="h-4 w-4 text-rose-200/70" />
          <h3 className="text-[15px] font-semibold">Reported content</h3></div>
        <p className="mt-1 text-sm text-white/55">Posts and comments members flagged. Removing content resolves its reports.</p>
        <ul className="mt-4 space-y-3">
          {reportsQ.isLoading && <li className="flex items-center gap-2 py-3 text-sm text-white/50"><Loader2 className="h-4 w-4 animate-spin" /> Loading reports…</li>}
          {!reportsQ.isLoading && reports.length === 0 && <li className="py-3 text-sm text-white/40">No open reports. 🎉</li>}
          {!reportsQ.isLoading && reports.map((r) => (
            <li key={r.report_id} className="rounded-xl border border-white/10 bg-white/[0.03] p-4">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="rounded-full bg-rose-500/15 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-rose-200">{r.reason?.replace(/_/g, " ")}</span>
                    <span className="rounded-full bg-white/10 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-white/55">{r.status || "open"}</span>
                    {r.author_name && <span className="text-xs text-white/50">by {r.author_name}</span>}
                  </div>
                  {r.snippet && <p className="mt-2 line-clamp-3 text-sm leading-relaxed text-white/70">{r.snippet}</p>}
                  <div className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-xs text-white/40">
                    {r.details && <span>“{r.details}”</span>}
                    {r.reporter && <span>Reported by {r.reporter}</span>}
                    {r.created_at && <span>{new Date(r.created_at).toLocaleDateString()}</span>}
                  </div>
                </div>
                <button
                  onClick={() => (r.target_type === "comment" ? delComment : delPost).mutate(r.target_id)}
                  disabled={delPost.isPending || delComment.isPending}
                  className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-rose-400/30 bg-rose-500/10 px-3 py-1.5 text-xs font-semibold text-rose-200 transition-colors hover:bg-rose-500/20 disabled:opacity-40">
                  <Trash2 className="h-3.5 w-3.5" /> Remove {r.target_type || "post"}
                </button>
              </div>
            </li>
          ))}
        </ul>
      </div>

      {/* Communities CRUD */}
      <div className="rounded-2xl border border-white/12 bg-white/[0.05] p-5 shadow-lg backdrop-blur sm:p-6">
        <div className="flex items-center gap-2"><UsersRound className="h-4 w-4 text-rose-200/70" />
          <h3 className="text-[15px] font-semibold">Communities</h3></div>
        <form onSubmit={(e) => { e.preventDefault(); if (form.name.trim()) createC.mutate(); }}
          className="mt-4 grid gap-3 sm:grid-cols-2">
          <Field label="Name"><input className={inputCls} value={form.name} onChange={(e) => set("name", e.target.value)} placeholder="AI & Digital" /></Field>
          <Field label="Category">
            <select className={inputCls} value={form.category} onChange={(e) => set("category", e.target.value)}>
              {COMMUNITY_CATEGORIES.map((c) => <option key={c} value={c} className="bg-[#140210]">{c}</option>)}
            </select>
          </Field>
          <Field label="Tagline"><input className={inputCls} value={form.tagline} onChange={(e) => set("tagline", e.target.value)} placeholder="Exploring AI, data and digital" /></Field>
          <Field label="Tags (comma-separated)"><input className={inputCls} value={form.tags} onChange={(e) => set("tags", e.target.value)} placeholder="ai, data, ml" /></Field>
          <div className="sm:col-span-2"><Field label="Description"><textarea className={inputCls} rows={2} value={form.description} onChange={(e) => set("description", e.target.value)} /></Field></div>
          <div className="sm:col-span-2"><Field label="Rules (one per line)"><textarea className={inputCls} rows={2} value={form.rules} onChange={(e) => set("rules", e.target.value)} placeholder={"Be respectful\nNo spam"} /></Field></div>
          <label className="flex items-center gap-2 text-sm text-white/70"><input type="checkbox" checked={form.is_featured} onChange={(e) => set("is_featured", e.target.checked)} /> Featured</label>
          <label className="flex items-center gap-2 text-sm text-white/70"><input type="checkbox" checked={form.requires_approval} onChange={(e) => set("requires_approval", e.target.checked)} /> Requires approval to join</label>
          <div className="sm:col-span-2">
            <button type="submit" disabled={!form.name.trim() || createC.isPending}
              className="inline-flex items-center justify-center gap-2 rounded-xl px-5 py-2.5 text-sm font-semibold text-white shadow-lg transition-transform enabled:hover:scale-[1.02] disabled:opacity-40"
              style={{ backgroundImage: "linear-gradient(135deg, #FB923C 0%, #DB2777 100%)" }}>
              {createC.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Plus className="h-4 w-4" />} Create community
            </button>
          </div>
        </form>

        <ul className="mt-5 divide-y divide-white/10">
          {communitiesQ.isLoading && <li className="flex items-center gap-2 py-3 text-sm text-white/50"><Loader2 className="h-4 w-4 animate-spin" /> Loading communities…</li>}
          {!communitiesQ.isLoading && communities.length === 0 && <li className="py-3 text-sm text-white/40">No communities yet.</li>}
          {!communitiesQ.isLoading && communities.map((c) => (
            <li key={c.id} className="flex items-center justify-between gap-3 py-3">
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <span className="truncate text-[15px] font-medium">{c.name}</span>
                  {c.isFeatured && <span className="shrink-0 rounded-full bg-amber-400/15 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-amber-200">Featured</span>}
                  <span className="shrink-0 rounded-full bg-white/10 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-white/55">{c.category}</span>
                </div>
                <div className="mt-0.5 truncate text-xs text-white/45">{c.memberCount} member{c.memberCount === 1 ? "" : "s"} · {c.postCount} post{c.postCount === 1 ? "" : "s"}{c.tagline ? ` · ${c.tagline}` : ""}</div>
              </div>
              <button onClick={() => delC.mutate(c.id)} disabled={delC.isPending} aria-label={`Delete ${c.name}`}
                className="shrink-0 rounded-lg p-2 text-white/50 transition-colors hover:bg-rose-500/15 hover:text-rose-300 disabled:opacity-40">
                <Trash2 className="h-4 w-4" />
              </button>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}

/* ── Messages (member → admin threads) ────────────────────────────────────── */
function MessagesTab() {
  const qc = useQueryClient();
  const [openId, setOpenId] = React.useState<string | null>(null);
  const [reply, setReply] = React.useState("");
  const threadsQ = useQuery({
    queryKey: ["alumni-threads"], queryFn: () => alumniApi.messageThreads(), staleTime: 10_000,
  });
  const threads: AlumniThread[] = threadsQ.data?.threads ?? [];
  const threadQ = useQuery({
    queryKey: ["alumni-thread", openId], queryFn: () => alumniApi.messageThread(openId!),
    enabled: !!openId, staleTime: 5_000,
  });
  const thread = threadQ.data;

  const send = useMutation({
    mutationFn: () => alumniApi.replyThread(openId!, reply.trim()),
    onSuccess: () => { setReply(""); toast.success("Reply sent");
      qc.invalidateQueries({ queryKey: ["alumni-thread", openId] });
      qc.invalidateQueries({ queryKey: ["alumni-threads"] }); },
    onError: (e: any) => toast.error(detail(e) || "Couldn't send that reply."),
  });

  const memberOf = (t: AlumniThread) => t.participants.find((p) => p.role !== "admin") || t.participants[0];

  return (
    <section className="mt-5 grid gap-4 md:grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)]">
      {/* Thread list */}
      <div className="rounded-2xl border border-white/12 bg-white/[0.05] p-4 shadow-lg backdrop-blur">
        <p className="px-1 text-sm text-white/55">Member → admin messages.</p>
        <ul className="mt-3 space-y-1">
          {threadsQ.isLoading && <li className="flex items-center gap-2 py-3 text-sm text-white/50"><Loader2 className="h-4 w-4 animate-spin" /> Loading…</li>}
          {!threadsQ.isLoading && threads.length === 0 && <li className="py-3 text-sm text-white/40">No messages yet.</li>}
          {!threadsQ.isLoading && threads.map((t) => {
            const m = memberOf(t);
            return (
              <li key={t.id}>
                <button onClick={() => setOpenId(t.id)}
                  className={`w-full rounded-xl px-3 py-2.5 text-left transition-colors ${openId === t.id ? "bg-white/[0.12]" : "hover:bg-white/[0.06]"}`}>
                  <div className="flex items-center justify-between gap-2">
                    <span className="truncate text-sm font-medium">{m?.fullName || m?.id || "Member"}</span>
                    {t.unreadCount > 0 && <span className="shrink-0 rounded-full bg-rose-500/80 px-1.5 text-[10px] font-bold text-white">{t.unreadCount}</span>}
                  </div>
                  {t.lastMessage && <div className="mt-0.5 truncate text-xs text-white/45">{t.lastMessage.body || (t.lastMessage.hasAttachments ? "📎 Attachment" : "")}</div>}
                </button>
              </li>
            );
          })}
        </ul>
      </div>

      {/* Thread view */}
      <div className="rounded-2xl border border-white/12 bg-white/[0.05] p-4 shadow-lg backdrop-blur">
        {!openId && <div className="flex h-full min-h-[200px] items-center justify-center text-sm text-white/40">Select a conversation.</div>}
        {openId && threadQ.isLoading && <div className="flex items-center gap-2 py-3 text-sm text-white/50"><Loader2 className="h-4 w-4 animate-spin" /> Loading…</div>}
        {openId && thread && (
          <div className="flex h-full flex-col">
            <div className="flex-1 space-y-2 overflow-y-auto pr-1" style={{ maxHeight: 360 }}>
              {(thread.messages ?? []).length === 0 && <p className="py-3 text-sm text-white/40">No messages in this thread.</p>}
              {(thread.messages ?? []).map((msg) => (
                <div key={msg.id} className={`max-w-[85%] rounded-2xl px-3.5 py-2 text-sm ${msg.sender.id === (thread.participants.find((p) => p.role === "admin")?.id) ? "ml-auto bg-rose-500/20 text-white" : "bg-white/[0.08] text-white/85"}`}>
                  <div className="mb-0.5 text-[11px] text-white/45">{msg.sender.fullName || msg.sender.id}</div>
                  {msg.body}
                  {msg.attachments?.length > 0 && (
                    <div className="mt-1.5 space-y-1">
                      {msg.attachments.map((a) => (
                        <a key={a.id} href={a.url} target="_blank" rel="noreferrer"
                          className="flex items-center gap-1.5 text-xs text-rose-200 underline underline-offset-2">
                          <FileText className="h-3.5 w-3.5" /> {a.fileName}
                        </a>
                      ))}
                    </div>
                  )}
                </div>
              ))}
            </div>
            <form onSubmit={(e) => { e.preventDefault(); if (reply.trim()) send.mutate(); }}
              className="mt-3 flex items-end gap-2 border-t border-white/10 pt-3">
              <textarea className={inputCls} rows={2} value={reply} onChange={(e) => setReply(e.target.value)} placeholder="Reply as admin…" />
              <button type="submit" disabled={!reply.trim() || send.isPending}
                className="inline-flex shrink-0 items-center justify-center gap-2 rounded-xl px-4 py-2.5 text-sm font-semibold text-white shadow-lg transition-transform enabled:hover:scale-[1.02] disabled:opacity-40"
                style={{ backgroundImage: "linear-gradient(135deg, #FB923C 0%, #DB2777 100%)" }}>
                {send.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
              </button>
            </form>
          </div>
        )}
      </div>
    </section>
  );
}

/* ── App sign-ins (mobile login audit) ────────────────────────────────────── */
function LogsTab() {
  const { data, isLoading } = useQuery({
    queryKey: ["alumni-login-audit"], queryFn: () => alumniApi.loginAudit(300), staleTime: 15_000,
  });
  // Newest first, regardless of the order the API returns.
  const events: AlumniLoginEvent[] = [...(data?.events ?? [])].sort(
    (a, b) => new Date(b.at).getTime() - new Date(a.at).getTime(),
  );

  return (
    <section className="mt-5 rounded-2xl border border-white/12 bg-white/[0.05] p-5 shadow-lg backdrop-blur sm:p-6">
      <div className="flex items-center gap-2 text-sm text-white/55">
        <LogIn className="h-4 w-4 shrink-0 text-rose-200/70" />
        {isLoading ? "Loading sign-ins…"
          : `${events.length} sign-in${events.length === 1 ? "" : "s"}`}
      </div>

      {isLoading ? (
        <div className="mt-4 flex items-center gap-2 text-sm text-white/50">
          <Loader2 className="h-4 w-4 animate-spin" /> Loading sign-ins…
        </div>
      ) : events.length === 0 ? (
        <p className="mt-4 text-sm text-white/40">No sign-ins yet.</p>
      ) : (
        <div className="mt-4 overflow-x-auto">
          <table className="w-full min-w-[520px] border-collapse text-sm">
            <thead>
              <tr className="border-b border-white/10 text-left text-xs font-semibold uppercase tracking-wide text-white/45">
                <th className="py-2 pr-4 font-semibold">When</th>
                <th className="py-2 pr-4 font-semibold">Name</th>
                <th className="py-2 pr-4 font-semibold">Email</th>
                <th className="py-2 font-semibold">Platform</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/[0.07]">
              {events.map((e) => (
                <tr key={e.id} className="text-white/80">
                  <td className="py-2.5 pr-4 align-top whitespace-nowrap text-white/60">{fmtDate(e.at)}</td>
                  <td className="py-2.5 pr-4 align-top font-medium text-white/90">{e.name || "—"}</td>
                  <td className="py-2.5 pr-4 align-top text-white/70">{e.email}</td>
                  <td className="py-2.5 align-top text-white/60">
                    {e.platform || "—"}{e.appVersion ? ` · ${e.appVersion}` : ""}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

/* ── Image field: URL input + optional upload + preview thumbnail ─────────── */
function ImageField({ label, value, onChange, placeholder = "https://…" }: {
  label: string; value: string; onChange: (url: string) => void; placeholder?: string;
}) {
  const fileRef = React.useRef<HTMLInputElement>(null);
  const [uploading, setUploading] = React.useState(false);

  const onFile = async (ev: React.ChangeEvent<HTMLInputElement>) => {
    const file = ev.target.files?.[0];
    ev.target.value = ""; // let the same file be picked again later
    if (!file) return;
    setUploading(true);
    try {
      const res = await alumniApi.uploadImage(file);
      onChange(res.url);
      toast.success("Image uploaded");
    } catch (err: any) {
      toast.error(detail(err) || "Couldn't upload that image.");
    } finally {
      setUploading(false);
    }
  };

  return (
    <Field label={label}>
      <div className="flex items-start gap-2">
        {value ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={value} alt="" className="h-11 w-11 shrink-0 rounded-lg border border-white/15 bg-white/[0.04] object-cover" />
        ) : null}
        <input value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder}
          className={`min-w-0 flex-1 ${inputCls}`} />
        <input ref={fileRef} type="file" accept="image/*" className="hidden" onChange={onFile} />
        <button type="button" onClick={() => fileRef.current?.click()} disabled={uploading}
          aria-label={`Upload ${label.toLowerCase()}`}
          className="inline-flex shrink-0 items-center gap-1.5 rounded-xl border border-white/15 bg-white/[0.06] px-3 py-2.5 text-sm font-semibold text-white/80 transition-colors hover:bg-white/[0.12] disabled:opacity-40">
          {uploading ? <Loader2 className="h-4 w-4 animate-spin" /> : <Upload className="h-4 w-4" />} Upload
        </button>
      </div>
    </Field>
  );
}

const inputCls =
  "w-full rounded-xl border border-white/15 bg-white/[0.06] px-3.5 py-2.5 text-[15px] text-white placeholder:text-white/40 outline-none transition-colors focus:border-rose-300/50 focus:bg-white/[0.09]";
function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="block">
      <span className="mb-1 block text-xs font-medium text-white/50">{label}</span>
      {children}
    </label>
  );
}

function toIso(local: string): string {
  // datetime-local gives "YYYY-MM-DDTHH:mm" in local time → UTC ISO-8601.
  const d = new Date(local);
  return isNaN(d.getTime()) ? local : d.toISOString();
}
function fmtDate(iso?: string): string {
  if (!iso) return "";
  const d = new Date(iso);
  return isNaN(d.getTime()) ? iso : d.toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
}
function detail(e: any): string {
  return String(e?.message || "").replace(/^\d+:\s*/, "").replace(/^\{"detail":"|"\}$/g, "");
}
