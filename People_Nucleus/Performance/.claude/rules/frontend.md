---
paths:
  - "web/**"
---

# Frontend work: load the design skills

This rule loads automatically whenever a file under `web/` is read or edited. The owner approved all design skills in `.claude/skills/` for frontend work (5 Oct 2026). Using them is required, not optional.

## 1. Always, at the start of any frontend task

Before writing or changing UI code, invoke these with the Skill tool, in this order. Once invoked, a skill stays in context for the session; don't invoke it again.

1. `perf-ui-design`: project rules; it overrides every other skill where they conflict.
2. `emil-design-eng`: polish, component and motion judgment.
3. `design-taste-frontend`: anti-slop baseline (layout, type, spacing).
4. `minimalist-ui`: the house visual style for this app (calm, editorial, data-first).

## 2. Whenever the task matches, also invoke

| The task involves | Invoke |
|---|---|
| Any animation, transition or motion | `animate`, then `animejs` if anime.js is used |
| Writing or changing anime.js code | `animejs` |
| Glass, frosted or floating panels, agent chat dock, command bar | `liquid-glass` |
| AI agent presence or "agent is working" visual | `liquid-orb`, `circle-loaders` |
| Loading, spinner, pending or syncing state | `circle-loaders` |
| WebGL / 3D background, sign-in page, empty state backdrop | `threeui` |
| Finishing a component or screen that has motion | `review-animations` |
| Many animations, or "make it feel better" | `improve-animations`, `find-animation-opportunities` |
| Naming a motion effect | `animation-vocabulary` |
| Springs, gestures, drag, sheets, materials, typography detail | `apple-design` |
| Finishing a component or screen that shows people or data | `break-ui` |
| Phone layout, touch, safe areas, PWA | `mobile-native` |
| Toasts | `ask-sonner` |
| Alex (the voice assistant character), its intro, stage or captions | `animation-principles`, `motion-art-direction`, `shot-composition` |
| Janky motion, layout thrash, FLIP, animating size or position | `60fps-animation` |
| Any motion that needs a reduced-motion path | `accessible-animation` |
| Hover, press, toggle, drawer or list add/remove feedback | `micro-interaction` (use its CSS recipes; Framer Motion isn't installed) |
| Route changes, View Transitions, Alex staying put across pages | `page-transition-animation` |
| Animated SVG, line draw-on, morphing, motion along a path | `svg-animation` |
| Animated background, aurora, mesh gradient, particles | `motion-background` |
| JazzWorld logo intro, splash or loader | `logo-animation` |
| Choosing any new frontend library | `pick-ui-library` (then ask the owner, per `CLAUDE.md`) |
| Restyling an existing screen | `redesign-existing-projects` |
| Generating a long file or many files in one go | `full-output-enforcement` |
| The user asks for several versions or options of a piece of UI | `prototype` |

## 3. Only when the user asks for that specific thing

These conflict with the house style or target other platforms. Invoke only on an explicit request: `high-end-visual-design`, `industrial-brutalist-ui`, `gpt-taste` (GSAP), `design-taste-frontend-v1`, `stitch-design-taste` (Google Stitch), `image-to-code`, `imagegen-frontend-web`, `imagegen-frontend-mobile`, `brandkit`, `animate-expo` (React Native), `write-swift` (Swift).

## Conflicts

`CLAUDE.md` > `perf-ui-design` > library skills > general taste skills. When two skills disagree, follow the higher one and say which rule you followed.

## Frontend guidelines

Kinds of item: **BRD** (plain BRD), **`*`** (Developer BRD section 10 UX table), **Practice** (standard for the stack; follow unless the owner says otherwise). Libraries: `CLAUDE.md` section 4 only. How-to (forms, tables, colours, errors): `CONTRIBUTING.md`.

**Shell and look (Project decision, A-76 to A-83).** Desktop: charcoal sidebar (`nav aria-label="Main"`), top bar with search (Ctrl+K), theme toggle, bell and person; phone: bottom tab bar, scrolling past five destinations. Colours are tokens in `globals.css` (brand red `#D71920`, charcoal, cool greys, status tones with tints), each written once with `light-dark()`; never hard-code colours. Radius: controls 8px, panels 14px, chips full. Motion tokens `--ease-out`, `--ease-in-out`, `--ease-drawer`; a global reduced-motion block. Brand moments (logo gradient, hero, sign-in) only on brand surfaces. Text always on glass, never on the aurora; cards and rings may lead on data screens with the list kept beside them.

**Principles (BRD).**
- Dense and quiet: one list per screen, rows not cards, details folded away. Few destinations.
- Teams and mobile are front doors. Every employee and manager action works on mobile (PWA) `*` (UX-11).
- Speed: a KPI in under 3 minutes; feedback in 3 taps or fewer; most employee actions under 3 taps from a Teams message `*`.
- Every agent suggestion shows its sources and confidence in one tap. Agent numbers are copied from the engine, never computed in the browser.
- WCAG 2.1 AA; English UI; Urdu input accepted in free-text fields `*` (UX-12). Browsers: latest Edge, Chrome, Safari; Teams desktop and mobile `*`.

**Screen patterns (`*`).**

| ID | Screen | Pattern |
|---|---|---|
| UX-01 | My performance | One list of KPI rows (name, parent, weight, progress, confidence); row expands to history and evidence; feedback and check-ins are rows in the same list, filtered by chips |
| UX-02 | Add a KPI | One text box (voice allowed); Goal Agent draft inline with 3 parent chips, each showing the parent's current progress (BRD); weight remaining to 100% always visible |
| UX-04 | Team list | One row per person: KPI status, last check-in, feedback count, proposed rating; overdue sorts to the top |
| UX-05 | Calibration room | Grid by person, evidence pack on expand, live distribution and live STI pool cost; every change asks for a reason |
| UX-06 | Pay review desk | Row per person: rating, CR, matrix %, floor, recommended, adjusted, reason; live budget bar per manager and band |
| UX-07 | Scorecard view | Line rows: actual, tier label (provisional, closed, locked), achievement, payout level, forecast range, required run-rate |
| UX-09 | Matrix Builder | Options A/B/C side by side: cost, people lifted by floors, ordering checks passed; approve one |
| UX-10 | My reward letter | Letter plus a "how this was calculated" panel |

**Rules that reach the frontend (`CLAUDE.md` section 3).**
- No pay or score maths in the browser. Show what the API returns, with its rule version. Money arrives in integer minor units; format only for display.
- The browser never decides access. Hide what the API does not return; do not filter sensitive data on the client. Ratings and pay are not shown before the CPO's release date, even if cached.
- Every change to a rating or pay number, and every override, asks for a reason before it is sent.
- Show the state of every record as a text label, not colour alone.
- Agent output is visibly marked as a draft until a person accepts, edits or rejects it; all three actions are offered.

**Practice.**
- Components: shadcn/ui and the shared TanStack Table setup for every list. Tokens in the Tailwind theme and CSS variables; no hard-coded hex values or pixel sizes.
- Layout: mobile first; rows collapse to two lines on narrow screens; no horizontal page scroll except inside a table; tap targets at least 44 px. Every list has loading, empty, error and no-access states.
- Numbers: right-aligned, tabular figures, fixed decimals per measure; percentages and PKR through one shared helper. Dates and working days come from the API.
- Accessibility: contrast 4.5:1 (3:1 for large text and UI parts); visible focus; everything works by keyboard; a label on every field; errors announced and tied to their field; Radix primitives for expandable rows, chips and drawers; `dir="auto"` on Urdu text inputs and where that text is shown.
- Code: Next.js holds no business logic, no database access and no route handlers holding rules. API types are generated from FastAPI's OpenAPI schema. Server components for reading; client components only for interaction. The API's validation is the one that counts. Copy is plain English in the BRD's terms.
- Charts: Recharts via shadcn/ui using the chart colour tokens, each with a text or table alternative. Icons: Lucide; `aria-hidden` beside a label, `aria-label` on icon-only buttons.
- PWA: cache only static assets; never cache API responses holding ratings or pay. Urdu font self-hosted with `next/font`, applied only to Urdu text.
- Mobbin for UI references once its plan is active: layout ideas only, the principles above win; cite the links in the pull request.
