# MOXIV Enterprise — Design System

Design language: **Modern Enterprise** — minimal, premium, calm, information-dense without clutter.
Reference points: Stripe Dashboard (data clarity), Linear (speed & keyboard), Notion (whitespace &
typography), Vercel (restraint), Workday/Salesforce (enterprise depth).

## 1. Color Tokens (semantic, HSL, light/dark)

Brand / status (from brief):
- **Primary** `#2563EB` (blue-600) — actions, links, focus.
- **Secondary** `#4F46E5` (indigo-600) — AI/intelligence surfaces, accents.
- **Success** `#16A34A` · **Warning** `#F59E0B` · **Danger** `#DC2626`.
- **Neutral** — Slate scale (50→950).

Semantic tokens (CSS variables, consumed by Tailwind):
```
--background --foreground
--card --card-foreground
--popover --popover-foreground
--primary --primary-foreground
--secondary --secondary-foreground
--muted --muted-foreground
--accent --accent-foreground
--success/-foreground  --warning/-foreground  --danger/-foreground
--border --input --ring
--sidebar / --sidebar-foreground / --sidebar-accent (slightly deeper than background)
--chart-1..8 (categorical, colorblind-aware; see dataviz)
```
Light: white/near-white backgrounds, slate-900 text, subtle slate-200 borders.
Dark: slate-950 base, slate-900 cards, slate-100 text, slate-800 borders, primary lifts to blue-500.

## 2. Typography
- Family: **Inter** (variable) via `next/font`; tabular numerals for tables/metrics; JetBrains Mono for code/IDs.
- Scale (rem): display 2.25 / h1 1.875 / h2 1.5 / h3 1.25 / lg 1.125 / base 0.9375 / sm 0.875 / xs 0.75.
- Weights: 400 body, 500 UI labels, 600 headings/emphasis, 700 display.
- Line-height generous (1.5 body, 1.2 headings). Tracking tight on large headings (-0.02em).

## 3. Spacing & Radius
- 4px base grid. Section padding 24–32px; card padding 20–24px; compact rows 8–12px.
- Radius: sm 8 / **md 12 / lg 16 / xl 18** (per brief) / full for pills & avatars.

## 4. Elevation
- Flat-first. Shadows are soft and low: `shadow-sm` (cards), `shadow-md` (popovers), `shadow-lg`
  (modals/command palette). Borders do most of the separation work.
- **Glass** only on: top bar (backdrop-blur), command palette, avatar stage overlays, sticky headers.

## 5. Motion (Framer Motion)
- Durations 120–240ms; easing `[0.16,1,0.3,1]` (easeOutExpo-like). Respect `prefers-reduced-motion`.
- Patterns: fade+rise for content mount (8px), stagger 30ms for lists/cards, layout animations for
  tabs/kanban, spring for drawers/sheets. Waveform & avatar talking use continuous subtle loops.
- Micro-interactions: button press scale 0.98, hover lift on cards, icon transitions, number roll-ups on KPIs.

## 6. Data Visualization
- Recharts, themed via chart CSS vars. Categorical palette colorblind-safe; sequential for heatmaps.
- No 3D, no heavy gradients. Gridlines subtle; tooltips glassy; empty-state per chart.
- Radar for competencies; area/line for trends; funnel for hiring; bar for comparisons; heatmap for skills.

## 7. Component states
Every interactive element defines: default / hover / active / focus-visible (ring) / disabled / loading.
Tables: hover row, selected row, sticky header, zebra optional, resizable/sortable columns.

## 8. Accessibility
- WCAG 2.1 AA contrast; visible focus rings; full keyboard operability; ARIA on menus/dialogs/tabs;
  reduced-motion; semantic landmarks; escape/return focus on overlays; hit targets ≥ 36px.

## 9. Iconography
- Lucide, 1.5–2px stroke, 16/18/20px. Consistent metaphors (Briefcase=Jobs, ShieldCheck=Integrity…).

## 10. Voice & tone
- Confident, concise, evidence-oriented. No exclamation spam. Numbers precise (2 sig figs on rates).
- Empty states: 1 line what-it-is + 1 line what-to-do + CTA. Errors: what happened + how to recover.
