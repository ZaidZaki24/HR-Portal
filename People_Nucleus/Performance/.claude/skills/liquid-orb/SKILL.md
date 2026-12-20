---
name: liquid-orb
description: Add an animated liquid-glass orb (WebGPU) made with the Liquid Orb Editor (lersent001.github.io/orb) as the visual presence of an AI agent — idle and thinking states, audio bands, export adaptation into a React client component, and the fallback when WebGPU is missing. Use when asked for an orb, an AI presence indicator, a "Siri-like" blob, or a visual for the Goal Agent, Feedback Agent or Pay Explainer.
---

# Liquid orb (Liquid Orb Editor export)

Editor: https://lersent001.github.io/orb/ · Source: https://github.com/LerSent001/orb (MIT; Toolcraft UI parts keep their own MIT notice). React + WebGPU/WGSL. **Not an npm package**: you design the orb in the editor and export code.

## Making an orb

1. Open the editor (needs a WebGPU browser: current Chrome or Edge).
2. Pick one of the 13 presets: `siri`, `voiceWave`, `aurora`, `plasma`, `chrome`, `opal`, `spectrum`, `frost`, `blueDrop`, `violetEmber`, `refractiveBlob`, `particleRibbon`, `chromaticMetal`.
3. Tune colour, speed, shape, glass refraction and outer glow. The URL hash holds the whole configuration: save that URL in the component's comment so the orb can be re-edited later.
4. Export **Web** (standalone page with WGSL shader). The SwiftUI/Metal export is irrelevant here.

## What the web export contains, and what to change

The export is a full HTML page: a `<canvas id="orb">`, a status element, an inline module script that requests a WebGPU adapter, two uniform sets (`stateSeeds.idle`, `stateSeeds.thinking`), and a frame loop that eases between them. It exposes:

```js
window.liquidOrb.getState();            // 'idle' | 'thinking'
window.liquidOrb.setState('thinking');  // eases to the other uniform set; throws on unknown state
window.liquidOrb.setAudioBands({ low, mid, high, all }); // 0–1, smoothed by the caller
window.liquidOrb.setAudioBands();       // stop audio response
```

Do not paste it into a page as is. Port it into a client component:

- `window.liquidOrb` is set with `Object.defineProperty` (non-configurable), so a second orb, a route change or a React StrictMode remount throws "Cannot redefine property". Replace the global with a handle returned from the component (a ref or an `onReady(handle)` prop).
- Look up the canvas by ref, not `#orb`, so several orbs can exist.
- Move the shader and state seeds into `components/agent-orb/` as modules; keep the editor URL beside them.
- On unmount: cancel the animation frame and call `device.destroy()` (the export does this in its error path; do it in cleanup too).

Skeleton:

```tsx
'use client';
import { useEffect, useRef, useState } from 'react';
import { startOrb, type OrbHandle } from './orb-runtime'; // the ported export script

export function AgentOrb({ state, size = 40 }: { state: 'idle' | 'thinking'; size?: number }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const handle = useRef<OrbHandle | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (!('gpu' in navigator) || reduce) { setFailed(true); return; }
    let cancelled = false;
    startOrb(canvas.current!, state)
      .then(h => (cancelled ? h.destroy() : (handle.current = h)))
      .catch(() => setFailed(true));
    return () => { cancelled = true; handle.current?.destroy(); handle.current = null; };
  }, []);

  useEffect(() => { handle.current?.setState(state); }, [state]);

  if (failed) return <StaticOrb size={size} state={state} />; // PNG poster, or a circle loader when thinking
  return <canvas ref={canvas} width={size * 2} height={size * 2} style={{ width: size, height: size }} aria-hidden />;
}
```

Pair it with visible text for screen readers, e.g. `<span role="status">Goal Agent is drafting…</span>`.

## Fallback is mandatory

WebGPU is missing on many managed corporate machines, older iOS, and Firefox by default. Fallback order:

1. WebGPU works and motion is allowed: live orb.
2. Otherwise: a static image of the orb (screenshot from the editor, exported as PNG or WebP at 2×).
3. In the thinking state without WebGPU: a circle loader (`circle-loaders` skill, `gooey` or `orbit` suit an orb).

## Use in this app

- One orb per agent surface, small (24–48 px) beside the agent's name in the chat dock or on a draft card. Never full-screen, never behind data.
- States map to agent activity only: `idle` (available), `thinking` (drafting, forecasting, explaining). Don't invent "success" or "approved" orb states; the agent never approves anything (`CLAUDE.md`).
- Pause rendering when the canvas is off screen (`IntersectionObserver`) or the tab is hidden (`visibilitychange`).
- Audio response is not needed: check-in recordings are handled elsewhere and need both people's consent. Don't wire the microphone to the orb.
- Each agent may get its own preset colour, but keep all six in one family so they read as one system.
