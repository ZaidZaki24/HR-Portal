---
name: animejs
description: Write correct anime.js v4 code (animate, createTimeline, stagger, spring, onScroll, createScope, createDraggable, svg.createDrawable / morphTo / createMotionPath, splitText, createLayout, waapi) in React / Next.js, with cleanup and reduced-motion handling. Use whenever animating with anime.js, or when a motion needs a timeline, stagger, spring or SVG line drawing that plain CSS transitions can't express. v4 syntax differs from v3; don't write v3 code.
---

# anime.js v4

Package `animejs`, checked at **4.5.0** (5 Oct 2026). MIT. ES modules, tree-shakeable.

```bash
npm i --save-exact animejs@4.5.0   # approved 5 Oct 2026; not installed until first used
```

Read `perf-ui-design` first for this project's motion rules. Use `animate` (Emil Kowalski) to decide whether something should move at all, and which curve and duration to use. Use this skill for the anime.js syntax.

## v3 habits that are wrong in v4

| v3 (wrong) | v4 (right) |
|---|---|
| `import anime from 'animejs'`, `anime({...})` | `import { animate } from 'animejs'`, `animate(targets, params)` |
| `targets: '.box'` inside params | targets are the **first argument** |
| `easing: 'easeOutQuad'` | `ease: 'outQuad'` |
| `direction: 'alternate'` | `alternate: true` |
| `anime.timeline()`, offset `'-=200'` in params | `createTimeline()`, `.add(targets, params, '-=200')` |
| `anime.stagger` | `import { stagger }` |
| `anime.setDashoffset` | `svg.createDrawable()` and the `draw` property |
| `begin` / `complete` / `update` | `onBegin` / `onComplete` / `onUpdate` |
| `spring(mass, stiffness, damping, velocity)` string | `spring({ mass, stiffness, damping })` (`createSpring` is deprecated) |

## Core

```ts
import { animate, stagger, spring, utils } from 'animejs';

animate('.kpi-row', {
  opacity: [0, 1],          // [from, to]
  y: { from: 8 },           // shorthand transforms: x, y, scale, rotate…
  duration: 220,
  delay: stagger(30, { from: 'first' }),
  ease: 'outQuad',
});
```

- Parameters: `duration` (ms), `delay`, `ease`, `loop` (number or `true`), `alternate`, `reversed`, `autoplay` (default `true`), `composition` (`'replace' | 'add' | 'blend' | 'none'`), `playbackRate`, and callbacks `onBegin`, `onUpdate`, `onLoop`, `onPause`, `onComplete`, `then()` (it returns a promise-like object).
- Eases: `linear`, `in/out/inOut` + `Quad | Cubic | Quart | Quint | Sine | Circ | Expo | Back | Elastic | Bounce`, parameterised forms such as `'outBack(1.2)'`, `cubicBezier()` and `steps()`, or `spring({ stiffness, damping, mass })`. For UI entering the screen use an `out*` ease; never `in*` (`animate` skill explains why).
- Controls on the returned object: `play()`, `pause()`, `resume()`, `restart()`, `reverse()`, `alternate()`, `seek(ms)`, `complete()`, `cancel()`, `revert()` (also removes the inline styles it added).
- `utils.set(targets, props)` sets values without animating; `utils.get(el, 'opacity')` reads them.

## Timeline

```ts
import { createTimeline, stagger } from 'animejs';

const tl = createTimeline({ defaults: { duration: 200, ease: 'outQuad' } })
  .add('.drawer', { x: { from: '100%' } })
  .add('.drawer-field', { opacity: [0, 1], delay: stagger(25) }, '-=120')  // overlap
  .label('fieldsIn')
  .call(() => focusFirstField(), 'fieldsIn');
```

Positions: absolute ms (`500`), relative (`'+=100'`, `'-=120'`), a label name, `'<'` (start of previous) or `'<<'`. Also `tl.set()`, `tl.sync(otherAnimation)`.

## React / Next.js: always scope and revert

anime.js touches the DOM, so it runs only in client components, inside `useEffect`, and is reverted on unmount (React StrictMode mounts twice in development).

```tsx
'use client';
import { useEffect, useRef } from 'react';
import { animate, createScope, stagger } from 'animejs';

export function KpiList({ items }: { items: Kpi[] }) {
  const root = useRef<HTMLUListElement>(null);

  useEffect(() => {
    const scope = createScope({
      root,                                        // selectors resolve inside root only
      mediaQueries: { reduce: '(prefers-reduced-motion: reduce)' },
    }).add(self => {
      const reduce = self?.matches.reduce;
      animate('li', {
        opacity: [0, 1],
        y: reduce ? 0 : { from: 8 },
        duration: reduce ? 120 : 220,
        delay: reduce ? 0 : stagger(30),
        ease: 'outQuad',
      });
    });
    return () => scope.revert();                   // undoes every animation it created
  }, [items.length]);

  return <ul ref={root}>{items.map(k => <li key={k.id}>{k.title}</li>)}</ul>;
}
```

- The scope's constructor reruns when a media query changes, so reduced motion updates live.
- `scope.add('name', fn)` registers methods callable from event handlers: `scope.methods.name()`.
- Animating state that React also renders causes fights. Animate only transform/opacity on elements React keeps mounted, or animate leaving elements before React removes them.

## Other modules

```ts
import { onScroll, createDraggable, svg, splitText, createLayout, waapi } from 'animejs';

// Scroll-linked (use sparingly; never scroll-jack data screens)
animate('.chart', { opacity: [0, 1], autoplay: onScroll({ enter: 'bottom top' }) });

// SVG line drawing, e.g. a progress ring or a checkmark when a KPI is agreed
animate(svg.createDrawable('.check path'), { draw: ['0 0', '0 1'], duration: 300, ease: 'outCubic' });

// Shape morph and motion path
animate('#shape-a', { d: svg.morphTo('#shape-b'), duration: 400 });
const { translateX, translateY, rotate } = svg.createMotionPath('#track');
animate('.dot', { translateX, translateY, rotate, duration: 1200, ease: 'linear' });

// Draggable with snapping (e.g. reorder handle; still provide keyboard reordering)
createDraggable('.handle', { x: false, y: { snap: 48 }, container: '.list' });

// Split text into words/chars for staggered headings (use rarely)
const { chars } = splitText('h1', { chars: true });

// Animate layout changes (FLIP) inside a root
const layout = createLayout('.board');  // then layout.update(() => { /* DOM change */ })

// WAAPI-backed, off the main thread, smaller: good for simple transform/opacity
waapi.animate('.toast', { opacity: [0, 1], y: { from: 6 }, duration: 180 });
```

Check the type definitions in `node_modules/animejs/dist/modules/**/*.d.ts` when unsure of a parameter; they are complete and current.

## Project limits

- No tweened numbers for scores, pay or ratings (see `perf-ui-design`). Don't use anime.js to animate a JavaScript object that feeds a displayed value.
- Prefer CSS transitions for a single hover or press state; reach for anime.js when you need sequencing, stagger, springs or SVG.
- UI motion 150–250 ms; drawers and sheets up to 300 ms. Nothing in a data screen loops.
