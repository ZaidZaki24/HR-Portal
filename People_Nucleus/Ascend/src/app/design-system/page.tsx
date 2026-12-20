"use client";

/**
 * Design system specimen.
 *
 * Renders the token layer, the three type roles and the foundational
 * primitives on one page in both themes, so the system can be judged on real
 * pixels rather than described.
 *
 * Not linked from any navigation — it exists to be looked at when changing
 * the token layer, and to catch a primitive that has drifted from the rest.
 */

import { useEffect, useState } from "react";
import { ArrowRight, Award, BookOpen, Check, Moon, Sun, Target } from "lucide-react";
import {
  Badge,
  Button,
  Callout,
  Card,
  Chip,
  EmptyState,
  Field,
  Input,
  LevelDots,
  ProficiencyMeter,
  Rungs,
  Progress,
  ProgressRing,
  Select,
  Skeleton,
  Spinner,
  Stat,
} from "@/components/ui";

const SWATCHES: { group: string; items: { name: string; token: string; note?: string }[] }[] = [
  {
    group: "Surfaces",
    items: [
      { name: "canvas", token: "var(--canvas)" },
      { name: "surface", token: "var(--surface)" },
      { name: "elevated", token: "var(--elevated)" },
      { name: "sunken", token: "var(--sunken)" },
    ],
  },
  {
    group: "Text ladder",
    items: [
      { name: "text-1", token: "var(--text-1)", note: "17.62:1" },
      { name: "text-2", token: "var(--text-2)", note: "8.40:1" },
      { name: "text-3", token: "var(--text-3)", note: "5.64:1" },
    ],
  },
  {
    group: "Brand",
    items: [
      { name: "brand", token: "var(--brand)", note: "#0d7377" },
      { name: "brand-strong", token: "var(--brand-strong)", note: "7.12:1" },
      { name: "brand-soft", token: "var(--brand-soft)" },
      { name: "ai", token: "var(--ai)" },
    ],
  },
  {
    group: "Semantic",
    items: [
      { name: "success", token: "var(--success)" },
      { name: "warning", token: "var(--warning)" },
      { name: "danger", token: "var(--danger)" },
      { name: "info", token: "var(--info)" },
    ],
  },
  {
    group: "Proficiency ramp",
    items: [
      { name: "level-1", token: "var(--level-1)" },
      { name: "level-2", token: "var(--level-2)" },
      { name: "level-3", token: "var(--level-3)" },
      { name: "level-4", token: "var(--level-4)" },
      { name: "level-5", token: "var(--level-5)" },
    ],
  },
];

const SCALE = [
  { role: "display", px: 34, cls: "text-display font-display", sample: "Stakeholder Management" },
  { role: "title", px: 24, cls: "text-title font-display", sample: "Build the Foundation" },
  { role: "heading", px: 19, cls: "text-heading", sample: "This week’s agenda" },
  { role: "read", px: 16, cls: "text-read", sample: "Getting outcomes through people who do not report to you." },
  { role: "body", px: 15, cls: "text-body", sample: "Default interface text at fifteen pixels." },
  { role: "support", px: 13, cls: "text-support text-muted", sample: "Dense row text, table cells, helper copy." },
  { role: "label", px: 12, cls: "eyebrow", sample: "Week 2 of 5 · 44 min" },
];

function Section({
  n,
  title,
  children,
  note,
}: {
  n: string;
  title: string;
  note?: string;
  children: React.ReactNode;
}) {
  return (
    <section className="border-t border-rule pt-8">
      <div className="mb-5 flex items-baseline gap-3">
        <span className="eyebrow shrink-0">{n}</span>
        <div>
          <h2 className="text-title">{title}</h2>
          {note ? <p className="mt-1 text-support text-muted">{note}</p> : null}
        </div>
      </div>
      {children}
    </section>
  );
}

export default function DesignSystemSpecimen() {
  const [dark, setDark] = useState(false);

  useEffect(() => {
    const stored = window.localStorage.getItem("ascend-theme");
    setDark(
      stored === "dark" || (!stored && window.matchMedia("(prefers-color-scheme: dark)").matches),
    );
  }, []);

  const toggle = () => {
    const next = !dark;
    setDark(next);
    document.documentElement.dataset.theme = next ? "dark" : "light";
    window.localStorage.setItem("ascend-theme", next ? "dark" : "light");
  };

  return (
    <div className="min-h-dvh bg-canvas">
      <div className="mx-auto max-w-[1100px] px-6 pb-24">
        {/* ── Masthead ─────────────────────────────────────────────── */}
        <header className="flex flex-wrap items-end justify-between gap-4 py-12">
          <div>
            <p className="eyebrow mb-3">Design system specimen</p>
            <h1>Ascend design system</h1>
            <p className="mt-3 max-w-[62ch] text-read text-muted">
              The token layer, three type roles and foundational primitives, rendered in the
              running application. Bricolage Grotesque for display, Hanken Grotesk for
              interface, IBM Plex Mono for figures — all self-hosted through next/font.
            </p>
          </div>
          <Button variant="secondary" onClick={toggle}>
            {dark ? <Sun size={15} /> : <Moon size={15} />}
            {dark ? "Light" : "Dark"}
          </Button>
        </header>

        <div className="space-y-10">
          {/* ── Type roles ─────────────────────────────────────────── */}
          <Section
            n="01"
            title="Type scale — eight steps"
            note="44 / 34 / 23 / 18 / 16 / 15 / 13 / 12. No half-pixel values, 12px floor."
          >
            <Card className="divide-y divide-rule">
              {SCALE.map((s) => (
                <div key={s.role} className="flex flex-wrap items-baseline gap-x-6 gap-y-1 p-4">
                  <span className="data w-[86px] shrink-0 text-support text-subtle">
                    {s.role}
                  </span>
                  <span className="data w-[52px] shrink-0 text-support text-subtle">{s.px}px</span>
                  <span className={s.cls}>{s.sample}</span>
                </div>
              ))}
            </Card>
          </Section>

          {/* ── Display face in situ ───────────────────────────────── */}
          <Section
            n="02"
            title="The display face, in context"
            note="Bricolage Grotesque is used for subjects and section headings only. Compare it against the UI face set at the same size."
          >
            <div className="grid gap-4 lg:grid-cols-2">
              <Card className="p-6">
                <p className="eyebrow mb-3">Week 2 of 5 · Strategic Thinking</p>
                <h2 className="text-display">Foundations of Business Strategy</h2>
                <p className="mt-2 text-support text-muted">
                  <span className="data">44 min</span> · Course · Darden via Coursera
                </p>
                <p className="mt-4 max-w-[52ch] text-read text-muted">
                  You measured Proficient; the role expects Advanced. This closes the
                  argument-structure gap before you apply it.
                </p>
                <div className="mt-5 flex flex-wrap gap-2">
                  <Button>
                    Continue <ArrowRight size={15} />
                  </Button>
                  <Button variant="ghost">Why this activity?</Button>
                </div>
              </Card>

              <Card className="p-6">
                <p className="eyebrow mb-3">Same object, UI face only</p>
                <h2 className="font-sans text-display">Foundations of Business Strategy</h2>
                <p className="mt-2 text-support text-muted">
                  <span className="data">44 min</span> · Course · Darden via Coursera
                </p>
                <p className="mt-4 max-w-[52ch] text-read text-muted">
                  The identical block set in Hanken Grotesk, for direct comparison. Judge the
                  two side by side rather than in isolation.
                </p>
                <div className="mt-5 flex flex-wrap gap-2">
                  <Button variant="secondary">Continue</Button>
                </div>
              </Card>
            </div>
          </Section>

          {/* ── Colour tokens ──────────────────────────────────────── */}
          <Section n="03" title="Colour tokens" note="Every value resolves in both themes from the same token set.">
            <div className="space-y-5">
              {SWATCHES.map((g) => (
                <div key={g.group}>
                  <p className="eyebrow mb-2">{g.group}</p>
                  <div className="flex flex-wrap gap-2">
                    {g.items.map((it) => (
                      <div
                        key={it.name}
                        className="w-[136px] overflow-hidden rounded-md"
                        style={{ boxShadow: "inset 0 0 0 1px var(--rule)" }}
                      >
                        <div style={{ background: it.token, height: 40 }} />
                        <div className="bg-surface px-2 py-1.5">
                          <p className="data text-label text-fg">{it.name}</p>
                          {it.note ? <p className="data text-label text-subtle">{it.note}</p> : null}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          </Section>

          {/* ── Surfaces ───────────────────────────────────────────── */}
          <Section
            n="04"
            title="Surface hierarchy — four levels"
            note="Content sits on the canvas in sheets that float. A card is the default container for a region; one raised object per screen; no card inside a card."
          >
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
              <div className="rounded-lg bg-canvas p-4" style={{ boxShadow: "inset 0 0 0 1px var(--rule)" }}>
                <p className="eyebrow mb-1">01 canvas</p>
                <p className="text-support text-muted">Page ground</p>
              </div>
              <Card className="p-4">
                <p className="eyebrow mb-1">02 surface</p>
                <p className="text-support text-muted">Content plane, soft shadow</p>
              </Card>
              <div className="card-raised p-4">
                <p className="eyebrow mb-1">03 elevated</p>
                <p className="text-support text-muted">The next-step object only</p>
              </div>
              <div className="rounded-lg bg-sunken p-4">
                <p className="eyebrow mb-1">04 interactive</p>
                <p className="text-support text-muted">Inputs, hover, table head</p>
              </div>
            </div>
          </Section>

          {/* ── Buttons and links ──────────────────────────────────── */}
          <Section n="05" title="Buttons and links" note="One primary action per screen. 44px hit area on touch surfaces.">
            <Card className="space-y-5 p-6">
              <div className="flex flex-wrap items-center gap-2">
                <Button>Primary</Button>
                <Button variant="secondary">Secondary</Button>
                <Button variant="ghost">Ghost</Button>
                <Button variant="danger">Danger</Button>
                <Button disabled>Disabled</Button>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <Button size="sm">Small</Button>
                <Button size="md">Medium</Button>
                <Button size="lg">Large</Button>
                <Button>
                  <Spinner /> Working
                </Button>
              </div>
              <div className="flex flex-wrap items-center gap-5 text-body">
                <a href="#01" className="text-brand-strong hover:underline">
                  A standard link
                </a>
                <a href="#01" className="inline-flex items-center gap-1 text-brand-strong hover:underline">
                  With an affordance <ArrowRight size={13} />
                </a>
                <span className="text-support text-subtle">
                  Links use brand-strong at 7.12:1, not brand.
                </span>
              </div>
            </Card>
          </Section>

          {/* ── Badges, chips, inputs ──────────────────────────────── */}
          <Section n="06" title="Badges, chips and inputs">
            <div className="grid gap-4 lg:grid-cols-2">
              <Card className="space-y-4 p-6">
                <p className="eyebrow">Badges and chips</p>
                <div className="flex flex-wrap items-center gap-2">
                  <Badge tone="brand">Brand</Badge>
                  <Badge tone="success">Met</Badge>
                  <Badge tone="warning">Moderate gap</Badge>
                  <Badge tone="danger">Critical</Badge>
                  <Badge tone="ai">AI</Badge>
                  <Badge tone="neutral">Course</Badge>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <Chip>Leadership</Chip>
                  <Chip active>Analytics</Chip>
                  <Chip>Digital</Chip>
                </div>
              </Card>
              <Card className="space-y-4 p-6">
                <Field label="Target level" hint="The level your role expects you to reach.">
                  <Select defaultValue="4">
                    <option value="3">3 · Proficient</option>
                    <option value="4">4 · Advanced</option>
                    <option value="5">5 · Expert</option>
                  </Select>
                </Field>
                <Field label="Minutes per day" error="Enter a value between 10 and 240.">
                  <Input defaultValue="450" invalid />
                </Field>
              </Card>
            </div>
          </Section>

          {/* ── Progress and competency ────────────────────────────── */}
          <Section
            n="07"
            title="Progress and competency indicators"
            note="Every figure appears as text. Level shows name plus ordinal, so the scale needs no learning."
          >
            <div className="grid gap-4 lg:grid-cols-2">
              <Card className="space-y-6 p-6">
                <div>
                  <p className="eyebrow mb-2">Proficiency, measured with a target</p>
                  <ProficiencyMeter current={2} target={4} />
                </div>
                <div>
                  <p className="eyebrow mb-2">Proficiency, not yet measured</p>
                  <ProficiencyMeter />
                </div>
                <div>
                  <p className="eyebrow mb-2">Compact, for dense rows</p>
                  <div className="flex items-center gap-4">
                    <LevelDots level={1} target={3} />
                    <LevelDots level={3} target={4} />
                    <LevelDots level={5} />
                  </div>
                </div>
                <div>
                  <p className="eyebrow mb-3">The ladder, at every scale it ships in</p>
                  <div className="flex flex-wrap items-end gap-6">
                    {(["xs", "sm", "md", "lg", "xl"] as const).map((size) => (
                      <span key={size} className="inline-flex flex-col items-start gap-2">
                        <Rungs current={2} target={4} size={size} animate={false} />
                        <span className="data text-label text-subtle">{size}</span>
                      </span>
                    ))}
                  </div>
                  <p className="mt-4 max-w-[52ch] text-support leading-relaxed text-muted">
                    Rungs climbed are solid, with the one actually reached a shade deeper.
                    Rungs the role requires but the learner has not reached are dashed. Rungs
                    outside the target are quiet. Height ascends, so the mark reads as a climb
                    before any colour is read — which is what lets it work without colour.
                  </p>
                </div>
              </Card>
              <Card className="space-y-6 p-6">
                <div>
                  <div className="mb-2 flex items-baseline justify-between">
                    <p className="eyebrow">Journey progress</p>
                    <p className="data text-support">7 of 25 · 28%</p>
                  </div>
                  <Progress value={28} />
                </div>
                <div>
                  <p className="eyebrow mb-2">Empty rail — must stay visible in both themes</p>
                  <Progress value={0} />
                </div>
                <div className="flex items-center gap-5">
                  <ProgressRing value={28}>
                    <span className="data text-support font-semibold">28</span>
                  </ProgressRing>
                  <div className="grid grid-cols-2 gap-x-8 gap-y-3">
                    <Stat label="Learning time" value="16 h 30 min" hint="37 items completed" />
                    <Stat label="Gap to target" value="1.56" unit="levels" hint="Against role" />
                  </div>
                </div>
              </Card>
            </div>
          </Section>

          {/* ── Data treatment ────────────────────────────────────── */}
          <Section
            n="08"
            title="Numerical and data treatment"
            note="IBM Plex Mono with tabular figures, so columns align and values compare."
          >
            <Card className="overflow-hidden">
              <div className="overflow-x-auto">
                <table className="w-full min-w-[620px] text-left">
                  <thead>
                    <tr className="bg-sunken">
                      <th className="eyebrow px-4 py-2.5 font-medium">Competency</th>
                      <th className="eyebrow px-4 py-2.5 font-medium">Measured</th>
                      <th className="eyebrow px-4 py-2.5 font-medium">Expected</th>
                      <th className="eyebrow px-4 py-2.5 text-right font-medium">Gap</th>
                      <th className="eyebrow px-4 py-2.5 text-right font-medium">Progress</th>
                    </tr>
                  </thead>
                  <tbody>
                    {[
                      ["Digital Fluency", "Foundational (1)", "Proficient (3)", "2", "0%"],
                      ["Stakeholder Management", "Developing (2)", "Advanced (4)", "2", "38%"],
                      ["Data-Driven Decision Making", "Developing (2)", "Proficient (3)", "1", "12%"],
                      ["Strategic Thinking", "Proficient (3)", "Proficient (3)", "met", "17%"],
                    ].map((r) => (
                      <tr key={r[0]} className="border-t border-rule">
                        <td className="px-4 py-2.5 text-support font-medium">{r[0]}</td>
                        <td className="data px-4 py-2.5 text-support text-muted">{r[1]}</td>
                        <td className="data px-4 py-2.5 text-support text-muted">{r[2]}</td>
                        <td className="data px-4 py-2.5 text-right text-support">
                          {r[3] === "met" ? (
                            <span className="text-success">met</span>
                          ) : (
                            <span>{r[3]} levels</span>
                          )}
                        </td>
                        <td className="data px-4 py-2.5 text-right text-support text-muted">{r[4]}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Card>
          </Section>

          {/* ── States ─────────────────────────────────────────────── */}
          <Section n="09" title="Feedback and states">
            <div className="space-y-4">
              <div className="grid gap-3 lg:grid-cols-2">
                <Callout tone="ai" title="Your plan adapted" icon={<Target size={15} />}>
                  Week 3 was trimmed because you were two activities ahead. The deadline is
                  unchanged.
                </Callout>
                <Callout tone="warning" title="Your deadline does not fit the gap">
                  The measured gap needs about 20 hours; three weeks at 30 minutes a day gives
                  8. Narrow the scope, extend to 8 weeks, or raise to 80 minutes a day.
                </Callout>
              </div>
              <div className="grid gap-3 lg:grid-cols-2">
                <EmptyState
                  compact
                  icon={<Award size={18} />}
                  title="No certifications recorded yet"
                  description="SCORM courses that report a passing score will appear here."
                />
                <Card className="space-y-3 p-5">
                  <p className="eyebrow">Loading</p>
                  <Skeleton className="h-4 w-3/4" />
                  <Skeleton className="h-4 w-1/2" />
                  <Skeleton className="h-4 w-2/3" />
                </Card>
              </div>
            </div>
          </Section>

          {/* ── Radius / shadow ───────────────────────────────────── */}
          <Section n="10" title="Radius and elevation" note="Six radius steps plus pill. Buttons and chips are pills; surfaces are soft rectangles.">
            <div className="grid gap-4 sm:grid-cols-2">
              <Card className="p-6">
                <p className="eyebrow mb-3">Radius</p>
                <div className="flex flex-wrap items-end gap-3">
                  {[
                    ["sm", "rounded-sm", "6px"],
                    ["md", "rounded-md", "10px"],
                    ["lg", "rounded-lg", "14px"],
                    ["xl", "rounded-xl", "18px"],
                    ["2xl", "rounded-2xl", "24px"],
                    ["3xl", "rounded-3xl", "28px"],
                    ["pill", "rounded-full", "999px"],
                  ].map(([n, cls, px]) => (
                    <div key={n} className="text-center">
                      <div className={`h-14 w-14 bg-brand-soft ${cls}`} style={{ boxShadow: "inset 0 0 0 1px var(--brand-line)" }} />
                      <p className="data mt-1.5 text-label text-subtle">{n}</p>
                      <p className="data text-label text-subtle">{px}</p>
                    </div>
                  ))}
                </div>
              </Card>
              <Card className="p-6">
                <p className="eyebrow mb-3">Elevation</p>
                <div className="flex flex-wrap items-end gap-4">
                  {[
                    ["sm", "var(--shadow-sm)"],
                    ["md", "var(--shadow-md)"],
                    ["lg", "var(--shadow-lg)"],
                  ].map(([n, sh]) => (
                    <div key={n} className="text-center">
                      <div className="h-14 w-20 rounded-lg bg-surface" style={{ boxShadow: sh }} />
                      <p className="data mt-2 text-label text-subtle">shadow-{n}</p>
                    </div>
                  ))}
                </div>
              </Card>
            </div>
          </Section>

          <Section n="11" title="Icon and modality vocabulary" note="One icon family, one stroke weight, sized on token steps.">
            <Card className="flex flex-wrap items-center gap-6 p-6">
              {(
                [
                  [BookOpen, "Course"],
                  [Target, "Practice"],
                  [Award, "Assessment"],
                  [Check, "Complete"],
                ] as const
              ).map(([Icon, label]) => (
                <span key={label} className="flex items-center gap-2 text-support text-muted">
                  <Icon size={16} strokeWidth={1.8} className="text-brand" />
                  {label}
                </span>
              ))}
            </Card>
          </Section>
        </div>

        <footer className="mt-12 border-t border-rule pt-6">
          <p className="text-support text-muted">
            Phase 1 specimen · not linked from navigation · safe to delete after sign-off.
            Brand <span className="data">#0d7377</span> retained on measurement. Light theme is
            the default; use the toggle above to check dark.
          </p>
        </footer>
      </div>
    </div>
  );
}
