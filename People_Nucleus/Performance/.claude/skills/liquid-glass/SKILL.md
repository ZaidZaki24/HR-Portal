---
name: liquid-glass
description: Build Apple-style "Liquid Glass" surfaces in React with @samasante/liquid-glass (glass.samasante.com) — the <Glass> lens that frosts, tints and refracts the live DOM, its optics, refract/behind copy mode, video/canvas lenses, and glass switches and sliders. Use when asked for glass, glassmorphism, frosted or refractive panels, a glass toolbar, command bar, agent chat dock or floating nav.
---

# liquid-glass (`@samasante/liquid-glass`)

Headless React lens by Sam Asante. Checked at **0.1.1** (5 Oct 2026). MIT, zero runtime dependencies, peer deps `react >=18`, `react-dom >=18`. Demo and docs: https://glass.samasante.com. Source: https://github.com/samasante/liquid-glass.

```bash
npm i --save-exact @samasante/liquid-glass@0.1.1   # installed in web/ (approved 5 Oct 2026)
```

Version 0.x: the API may change between minor versions. Pin the exact version.

## How it works (decides what you can expect)

A rounded-rectangle distance field is turned into a displacement map, fed to an SVG `feDisplacementMap`, with an RGB split for colour fringing. Geometry is driven by motion values updated every frame, so a moving lens doesn't re-render React.

The cross-browser catch:

- **Wrapping mode** (`<Glass>` around a styled box) frosts, tints and lights the edge in every browser, but **bends the live page behind it only in Chrome and Edge** (`backdrop-filter: url()`). In Safari and Firefox it still reads as glass, without the bend.
- **Copy mode** bends in Chrome, Safari and Firefox: either give the glass geometry and let it bend its own children, or pass `refract={node}` with a copy of what is behind it.

Jazz's corporate browser is most likely Edge or Chrome, but phones include iOS Safari. Design so the flat-frost version is acceptable on its own.

## Usage

```tsx
'use client';
import { Glass } from '@samasante/liquid-glass';

// Wrapping mode: style the box as usual; the translucent background is the tint.
<Glass className="rounded-2xl px-5 py-3" style={{ background: 'rgba(255,255,255,0.18)' }}>
  <CommandBar />
</Glass>

// In-place: bend its own children (a hero image, a card)
<Glass size={160} center={{ x: mx, y: my }}>
  <Hero />
</Glass>

// Copy mode: a panel over a photo it doesn't own; children render crisp on top
<Glass refract={<img src="/wallpaper.jpg" alt="" />} behind="#222" width={420} height={84} radius={20}>
  <Notification />
</Glass>
```

Rule for every mode: **`children` are the crisp layer on top.**

### `<Glass>` props

| Prop | Type | Notes |
|---|---|---|
| `children` | ReactNode | Content (DOM mode) |
| `refract` | ReactNode | Bend this copy instead; children sit crisp on top |
| `behind` | string | Fill for the copy's bleed edge; auto from page background; `"transparent"` to opt out |
| `optics` | `Partial<GlassOptics>` | The look (below) |
| `width`, `height` | number or motion value | Full px; default fits the element |
| `size` | `number \| [w, h]` | Shorthand |
| `radius` | number or motion value | Default: the element's radius |
| `center` | `{ x, y }` | Lens centre as 0–1 fraction (moving lens: switch thumb, slider) |
| `src`, `draw` | string, `(ctx, t) => void` | Video URL or canvas painter (WebGL mode) |
| `lenses` | `GlassSurfaceLens[]` | Many lenses over one video or canvas |
| `filterResolution` | number | Chromium supersample; `2` is crisp; forced to 1 in Safari |
| `live` | boolean | Re-rasterise each frame for self-animating content (Safari) |

Motion values: anything with `{ get(); on('change', cb) }`, including framer-motion `MotionValue`, plus the library's own `glassValue` / `animateGlassValue`.

### Optics

`strength` (0–1, `scaleX`/`scaleY` per axis), `depth`, `curvature`, `dispersion` (colour split), `bend` and `bendWidth` (the liquid rim), `sheen`, `sheenWidth`, `sheenFalloff`, `sheenAngle`, `specular`, `glow`, `glowSpread`, `glowFalloff`, `frost` (blur), `brightness`, `splay`. `sheenDark` and `*Shadow` are DOM mode only. One balanced default; override only what you need:

```tsx
<Glass optics={{ frost: 6, dispersion: 0.15, strength: 0.2 }} />
```

For this project keep `dispersion` low (≤ 0.2) and `frost` high enough that text behind the glass is unreadable; otherwise the glass competes with its own content.

### Ready-made pieces (copy, don't install)

`examples/` in the repo has a video player (`GlassVideoControls`), macOS-style switch, slider, notification and context menu. Copy the file into `components/glass/` and restyle; the engine stays on npm.

Glass essence of each:

```tsx
<Glass size={[90, 60]} radius={30} center={{ x: on ? 1 : 0 }}><SwitchTrack /></Glass>
<Glass size={[90, 60]} radius={30} center={{ x: value }} refract={<TrackFill value={value} />}><SliderTrack /></Glass>
```

A glass switch or slider must keep the real `<input>` underneath for keyboard and screen readers, as the examples do. Don't replace shadcn/ui's Switch and Slider in forms; use glass versions only on showcase surfaces.

## Where it fits in this app

- Good: the agent chat dock (Goal Agent, Pay Explainer) floating over the page; a command palette; a sticky top bar over the sign-in backdrop.
- Not on: tables, the pay grid, calibration boards, forms, modals with financial content. Glass over dense data makes both harder to read.
- One or two glass surfaces per screen at most. Each lens costs an SVG filter pass.
- Next.js: import in a client component; use `next/dynamic` with `ssr: false` if a hydration mismatch appears (filter ids are generated at runtime).
- Check contrast of text on glass against the lightest and darkest content that can pass behind it. Provide a solid fallback background when `prefers-reduced-transparency: reduce` matches.
