---
name: circle-loaders
description: Use the 24 monochrome circular SVG loaders from circleloaders.dominikakissi.com (bundled in loaders/, CC0) for loading, syncing and AI-agent "working" states — choosing one, theming light/dark, inlining safely in React/Next.js, sizing, speed and accessibility. Use when adding a spinner, loader, progress-unknown state, skeleton companion or agent-status indicator.
---

# Circle loaders

24 standalone animated SVGs by Dominika Kissi, https://circleloaders.dominikakissi.com. Licence **CC0** (public domain): copy freely, no attribution required (credit is kind). Pure SVG + CSS keyframes, no JavaScript, no dependency. Every file already honours `prefers-reduced-motion`.

All 24 are in `loaders/` next to this file (dark variant, copied 5 Oct 2026). Nothing to install.

## Pick one

| File | Cycle | What it shows | Good for |
|---|---|---|---|
| `latitude` | 2.4s | Seven bands, light wave climbing a sphere | Page or panel loading |
| `scanline` | 1.6–2.9s | Packets sliding along ruled lines | Import / upload in progress |
| `waveform` | 1.8s | Beads on a sine wave through bars | Speech-to-text, transcript processing |
| `aperture` | 2.1–3.9s | Three counter-rotating arcs | Generic spinner replacement |
| `meridian` | 3.6s | Six longitude circles turning | Syncing people data |
| `halftone` | 2.8s | Sonar through a dot matrix | Searching |
| `corona` | 2.2s | 24 spokes with a travelling swell | Generic spinner replacement |
| `moire` | 11s | Two rotating gratings | Long background job (slow, calm) |
| `lissajous` | 3.2s | Dashes tracing a 3:2 figure | Agent thinking |
| `orbit` | 2.6–4.2s | Beads on tilted elliptical tracks | Agent thinking, orb fallback |
| `iris` | 3s | Six blades opening and closing | Opening a document or drawer |
| `cascade` | 1.6–3.1s | Drops through vertical slits | Data feed arriving |
| `radar` | 2.8s | Sweep over a polar grid with blips | Scanning for issues (e.g. bias check) |
| `gyroscope` | 2.4–4.1s | Three spinning gimbals | Calculation running |
| `tide` | 2.6s | Level with running waves | Filling, budget being allocated |
| `gooey` | 2.2–4.4s | Metaballs fusing | Agent thinking, orb fallback |
| `rotor` | 7s | Text rotating on a circle | Avoid: its text is decorative noise |
| `tunnel` | 3s | Rings rushing toward the viewer | Avoid in this app: strong motion |
| `cardioid` | 2.6s | String art from a times table | Calculation running |
| `constellation` | 2.4s | Signal travelling through a graph | Cascade / reporting-line work |
| `volute` | 3.4s | Spiral drawing and erasing | Generating a draft |
| `escapement` | 2s | Pendulum with ghost arms | Waiting on someone (approval pending) |
| `venetian` | 2.6s | Slats turning | Switching views |
| `helix` | 3.4s | Two strands with rungs | Long job |

Pick **one or two** for the whole app and use them consistently: one for "loading", one for "an agent is working". Don't let each screen choose its own.

## Theming

The knobs live in the first rule of each file's `<style>`:

```css
svg { color: #f5f5f7; --rate: 1; }                                                  /* 22 files */
svg { color: #f5f5f7; --paper: #0a0a0c; --lit: .26; --shade: .62; --rate: 1; }      /* latitude */
svg { color: #f5f5f7; --blend: screen; --rate: 1; }                                 /* moire */
```

- `color` is the ink (everything is drawn in `currentColor`). `--rate` multiplies every duration (`1.5` is slower).
- Light-theme values from the site: ink `#131316`, paper `#fbfaf8`, blend `multiply`, lit `0`, shade `.16`. Dark: ink `#f5f5f7`, paper `#0a0a0c`, blend `screen`, lit `.26`, shade `.62`.

## Using them in Next.js

**As an image (simplest, isolated):** copy the file to `public/loaders/` and use `<img src="/loaders/orbit.svg" width={32} height={32} alt="" />`. The SVG's own styles can't leak. But the colour is fixed, so keep a light and a dark copy and swap by theme.

**Inline (themeable, preferred):** convert to a React component, and **remove or scope the bare `svg { … }` rule**. Inline, a `<style>` inside an SVG is global CSS, so `svg { color: #f5f5f7 }` would recolour every icon on the page. Replace it with the loader's own class (each root already has one, e.g. `.lat`, prefixed classes and keyframes), and let `color` inherit:

```tsx
// components/loaders/orbit-loader.tsx (generated from loaders/orbit.svg)
export function OrbitLoader({ size = 24, label = 'Loading' }: { size?: number; label?: string }) {
  return (
    <span role="status" className="inline-flex text-muted-foreground">
      <svg className="orb …" viewBox="0 0 64 64" width={size} height={size} fill="none" aria-hidden>
        <style>{`.orb { --rate: 1; } /* …rest of the file's rules, unchanged… */`}</style>
        {/* …file's shapes… */}
      </svg>
      <span className="sr-only">{label}</span>
    </span>
  );
}
```

Ink now follows the Tailwind text colour (`text-muted-foreground`, `text-primary`), so it works in both shadcn/ui themes. For `latitude`, also set `--paper` to the surface colour (`hsl(var(--background))`).

If two copies of the same loader are inlined on one page, the gradient and mask `id`s inside collide. They still render identically, so this is harmless, but if you tweak one copy, suffix its ids with `useId()`.

## Rules

- `role="status"` plus a text label on the wrapper; the SVG itself `aria-hidden`.
- Show a loader only after ~300 ms (so fast responses don't flash it), and for waits under a few seconds prefer a skeleton of the real layout.
- Sizes: 16–20 px inside buttons, 24–32 px inline, 48–96 px for a whole panel. Nothing larger.
- Don't put a loader where a number will appear (a pay cell, a score): use a skeleton bar of the number's width instead.
- `tunnel` and `rotor` are excluded for this app; everything else is fine.
