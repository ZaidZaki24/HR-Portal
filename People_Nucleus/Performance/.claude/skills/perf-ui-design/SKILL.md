---
name: perf-ui-design
description: Front door for any UI, visual design or motion work on the JazzWorld Performance & Reward web app (Next.js + shadcn/ui). Says which design skill or visual library to use for which screen (anime.js, liquid-glass, liquid orb, circle loaders, ThreeUI, taste-skill, Emil Kowalski's skills), and the project rules that override them. Use before building or restyling any screen, component, loader, animation or AI-agent indicator in this project.
---

# JazzWorld UI design: which skill, where, and what overrides it

This app is an internal enterprise tool for about 3,000 people: goals, KPIs, scorecards, ratings and pay. People use it on corporate laptops, phones and inside Microsoft Teams. Good taste here means calm, fast, legible and trustworthy. It is not a marketing site.

## Precedence

1. `CLAUDE.md` rules and project decisions. The stack is fixed: Next.js (frontend only), shadcn/ui (Tailwind), TanStack Table. Any new dependency is a technology choice: ask the owner first, with a suggestion.
2. This skill.
3. The library skills (`animejs`, `liquid-glass`, `liquid-orb`, `circle-loaders`, `threeui`).
4. The general taste skills (`design-taste-frontend`, `emil-design-eng`, and others). Their advice is aimed at landing pages and consumer apps. Where they push for dramatic layouts, GSAP, scroll-jacking or "awwwards" spectacle, this skill wins.

## Which tool for which job

| Job | Use | Skill |
|---|---|---|
| Base components, forms, tables, dialogs | shadcn/ui + TanStack Table (decided) | `emil-design-eng`, `minimalist-ui` for restraint |
| Micro-interactions: list enter, drawer, toast, tab underline, progress bar fill | CSS transitions first; anime.js when you need a timeline, stagger, spring or SVG drawing | `animate`, `animejs` |
| Reviewing motion you or someone else wrote | | `review-animations` (invoke explicitly), `improve-animations` |
| Finding where motion would help | | `find-animation-opportunities` |
| Loading and "working" states | Circle loaders (pure SVG, no JS) | `circle-loaders` |
| AI agent presence (Goal Agent drafting, Pay Explainer answering) | Liquid orb, with a circle-loader fallback | `liquid-orb` |
| A floating panel over rich content: command bar, agent chat dock, top nav over a hero | liquid-glass `<Glass>` | `liquid-glass` |
| Sign-in page or empty-state backdrop | ThreeUI, at most one per screen | `threeui` |
| Stress-testing a screen with worst-case data (long Urdu names, 0 KPIs, 40 KPIs) | | `break-ui` |
| Phone behaviour (safe areas, tap delay, 100vh) | | `mobile-native` |
| Toasts | Sonner (shadcn/ui's toast) | `ask-sonner` |
| Comparing several takes on one component | | `prototype` (invoke explicitly) |

Not relevant to this project, installed only because the whole repos were requested: `write-swift`, `animate-expo`, `imagegen-frontend-*`, `brandkit`, `image-to-code` (needs an image generator), `stitch-design-taste` (Google Stitch), `gpt-taste` (GSAP), `industrial-brutalist-ui`.

## Rules that come from the project, not from taste

- **Numbers are shown, never performed.** Scores, bonus amounts, increments, compa-ratios, budget totals and ratings appear at their final value. No count-up, odometer, or rolling-digit effect: the in-between values are numbers the engine never produced, which breaks "every number is copied from the engine". You may fade or slide the container in; the digits themselves must not tween.
- **No reveal theatre for ratings or pay.** Ratings and pay stay hidden until the CPO's release date. Don't build blurred previews, flip cards or "tap to reveal" animations that hold the value in the DOM before release. If the user may not see it, the server does not send it.
- **The AI never looks like the decider.** Agent visuals (orb, glass chat dock) go beside the human control, never on the approve button or the final number. An agent draft is always labelled as a draft.
- **Reduced motion is required.** Every animation honours `prefers-reduced-motion: reduce`: remove movement, keep at most a short opacity change. Circle loaders already do this; anime.js and WebGPU code must check it themselves.
- **Data screens stay still.** No ambient motion, 3D or glass on the pay grid, calibration room, scorecard tables or approval queues. Motion there only answers a user action (row added, cell saved, drawer opened), at 150–250 ms.
- **Performance budget.** Corporate laptops, often with no dedicated GPU. One WebGL or WebGPU canvas per page at most, paused when off screen or when the tab is hidden. Heavy visual libraries are imported dynamically (`next/dynamic` with `ssr: false`) only on the screens that use them.
- **Accessibility.** Text over glass or 3D must still meet WCAG AA contrast. Never place body text directly on a moving background. Loaders carry `role="status"` and an `aria-label`.
- **Teams.** Adaptive cards render none of this. Anything that must also work in Teams is designed plainly first.
- **Language.** English and Urdu input; test layouts with long names and right-to-left strings.

## Owner decisions on the UI overhaul (15 Oct 2026, A-76 to A-79)

- Cinematic motion is allowed on the shell, sign-in, logo, page transitions, the organisation graph, agent presence and empty states. Everything above about data screens and numbers still holds.
- The organisation graph (`components/organisation/org-graph.tsx`) may animate: cascade reveal, branches unfolding from their parent, the lit line of sight with flowing light. It answers the person's own actions and stops under reduced motion.
- The command palette (Ctrl+K) is the one liquid-glass surface in the shell; it opens with no animation.
- The sign-in stage has the one ThreeUI backdrop (`ConstellationField`); no other screen gets one.
- Manrope is the interface font; Geist Mono stays for codes.

## Second pass (15 Oct 2026, A-82 to A-85): these override the rules above where they differ

- The look is "aurora glass and living data", dark by default. A slow aurora (`components/visuals/aurora.tsx`) sits behind every page; panels, tables and cards are frosted glass (`glass`, `glass-strong` in `globals.css`). Text sits on glass, never on the aurora; glass falls back to solid under `prefers-reduced-transparency`.
- Cards and progress rings may lead on data screens, with the list kept as the full view (UX-01 stays below the home cards).
- Ambient motion is allowed everywhere, slow and composited; it stops under reduced motion.
- WebGL beyond sign-in: the home hero has one ThreeUI field, masked away from its text and paused off screen or in a hidden tab. Still one canvas a page.
- Unchanged: numbers never count up (a ring's arc may sweep, its digits are final from the first frame); every figure is the API's; no reveal theatre for ratings or pay; the AI never looks like the decider.

## Install status

Approved by the owner on 5 Oct 2026 and installed in `web/` with exact versions: `@samasante/liquid-glass` 0.1.1, `@designcodeio/threeui` 1.2.0, `three` 0.186.1. `animejs` 4.5.0 is approved but not installed (removed 23 Oct 2026 as never used); install that exact version when first needed. The circle loaders and the liquid orb are copied files, not packages. Approval covers using all the design skills in this folder, within the rules above.
