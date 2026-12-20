import React, { useEffect, useRef } from "react";

/* Jazzmin's orb: a small living "nucleus" drawn on a canvas. A glass sphere in the
   JazzWorld logo colours (red, crimson, magenta, plum, dark violet) with three
   coloured lights swirling and blending inside around a soft glowing core. Its edge
   ripples with sound:
     idle       breathes slowly, colours drift
     listening  swells and ripples with the microphone level
     thinking   the lights turn faster and three sparks orbit the core
     speaking   pulses with Jazzmin's own voice level
   getLevel() is read every frame (0..1), so the orb follows the voice without
   re-rendering React. Respects "reduce motion". */

// JazzWorld logo gradient, top to bottom, plus a light accent for the core
const PALETTE = [
  [224, 34, 36], // red
  [181, 18, 46], // crimson
  [150, 14, 66], // magenta
  [118, 10, 78], // plum
  [86, 6, 92] // dark violet
];
const CORE = [255, 196, 214];

const mix = (a, b, t) => a.map((v, i) => Math.round(v + (b[i] - v) * t));
const rgba = (c, a) => `rgba(${c[0]},${c[1]},${c[2]},${a})`;
// a colour that moves smoothly along the logo gradient and back
function hue(phase) {
  const n = PALETTE.length - 1;
  const p = ((phase % (2 * n)) + 2 * n) % (2 * n);
  const x = p <= n ? p : 2 * n - p;
  const i = Math.min(n - 1, Math.floor(x));
  return mix(PALETTE[i], PALETTE[i + 1], x - i);
}

const MOOD = {
  idle: { energy: 0.1, spin: 0.25, drift: 0.08 },
  listening: { energy: 0.28, spin: 0.55, drift: 0.16 },
  thinking: { energy: 0.3, spin: 1.7, drift: 0.22 },
  speaking: { energy: 0.26, spin: 0.75, drift: 0.14 }
};

// a closed, smoothly wobbling outline
function blob(ctx, cx, cy, r, t, amp, seed, points = 72) {
  const pts = [];
  for (let i = 0; i < points; i++) {
    const a = (i / points) * Math.PI * 2;
    const w =
      Math.sin(a * 3 + t * 1.3 + seed) * 0.5 +
      Math.sin(a * 5 - t * 0.9 + seed * 2.1) * 0.3 +
      Math.sin(a * 2 + t * 0.7 + seed * 3.7) * 0.2;
    const rr = r * (1 + amp * w);
    pts.push([cx + Math.cos(a) * rr, cy + Math.sin(a) * rr]);
  }
  ctx.beginPath();
  for (let i = 0; i <= points; i++) {
    const p = pts[i % points];
    const q = pts[(i + 1) % points];
    const mx = (p[0] + q[0]) / 2;
    const my = (p[1] + q[1]) / 2;
    if (i === 0) ctx.moveTo(mx, my);
    else ctx.quadraticCurveTo(p[0], p[1], mx, my);
  }
  ctx.closePath();
}

export default function NucleusOrb({ size = 52, mood = "idle", getLevel }) {
  const canvasRef = useRef(null);
  const moodRef = useRef(mood);
  const levelRef = useRef(getLevel);
  moodRef.current = mood;
  levelRef.current = getLevel;

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return undefined;
    const ctx = canvas.getContext("2d");
    const reduce = typeof window !== "undefined" && window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const box = size * 1.8; // room for the glow and the membranes to swell
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    canvas.width = Math.round(box * dpr);
    canvas.height = Math.round(box * dpr);

    let raf = 0;
    let last = performance.now();
    let t = Math.random() * 100;
    let spin = 0;
    let energy = 0.1;
    let level = 0;

    const frame = now => {
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      const m = MOOD[moodRef.current] || MOOD.idle;
      const raw = typeof levelRef.current === "function" ? Math.max(0, Math.min(1, levelRef.current() || 0)) : 0;
      // the voice level rises fast and falls slowly, like a VU meter
      level += (raw - level) * (raw > level ? 0.45 : 0.08);
      const speakingWobble = moodRef.current === "speaking" && raw === 0 ? 0.12 + 0.1 * Math.sin(now / 160) : 0;
      const target = m.energy + level * 0.9 + speakingWobble;
      energy += (target - energy) * 0.12;
      const speed = reduce ? 0 : 1;
      t += dt * (0.6 + m.drift * 6) * speed;
      spin += dt * m.spin * speed;

      const c = box / 2;
      const R = size * 0.42;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, box, box);

      // soft halo around the sphere
      const haloR = R * (1.3 + energy * 0.7);
      const halo = ctx.createRadialGradient(c, c, R * 0.6, c, c, haloR);
      const hc = hue(t * 0.35 + 1.5);
      halo.addColorStop(0, rgba(hc, 0.18 + energy * 0.3));
      halo.addColorStop(1, rgba(hc, 0));
      ctx.fillStyle = halo;
      ctx.beginPath();
      ctx.arc(c, c, haloR, 0, Math.PI * 2);
      ctx.fill();

      // listening: a thin ring that rides on the microphone level
      if (moodRef.current === "listening") {
        ctx.strokeStyle = rgba(hue(t * 0.4 + 2), 0.18 + level * 0.45);
        ctx.lineWidth = Math.max(1, size * 0.025);
        ctx.beginPath();
        ctx.arc(c, c, R * (1.14 + level * 0.4), 0, Math.PI * 2);
        ctx.stroke();
      }

      // the sphere: its edge ripples gently with the voice
      const SR = R * (1 + energy * 0.16);
      const edgeAmp = 0.018 + energy * 0.11;
      ctx.save();
      blob(ctx, c, c, SR, t * 1.2, edgeAmp, 0.7);
      ctx.clip();

      // deep base, lit from the top left
      const base = ctx.createRadialGradient(c - SR * 0.35, c - SR * 0.4, SR * 0.05, c, c, SR * 1.05);
      base.addColorStop(0, rgba(mix(hue(t * 0.2 + 2.5), [255, 255, 255], 0.12), 1));
      base.addColorStop(0.6, rgba(PALETTE[3], 1));
      base.addColorStop(1, "rgba(52,4,60,1)");
      ctx.fillStyle = base;
      ctx.fillRect(c - SR * 1.5, c - SR * 1.5, SR * 3, SR * 3);

      // three coloured lights swirl inside and overlap softly, keeping their colours
      ctx.globalCompositeOperation = "source-over";
      const lights = [
        { ph: 0, dir: 1, rad: 0.78, orbit: 0.34 },
        { ph: 1.7, dir: -1, rad: 0.7, orbit: 0.38 },
        { ph: 3.3, dir: 1, rad: 0.62, orbit: 0.3 }
      ];
      lights.forEach((L, k) => {
        const ang = spin * L.dir * (1 + k * 0.23) + k * 2.1;
        const off = SR * (L.orbit + energy * 0.12) * (0.85 + 0.15 * Math.sin(t * 0.9 + k));
        const x = c + Math.cos(ang) * off;
        const y = c + Math.sin(ang) * off;
        const r = SR * L.rad * (1 + energy * 0.2);
        const col = hue(t * 0.28 + L.ph);
        const g = ctx.createRadialGradient(x, y, 0, x, y, r);
        g.addColorStop(0, rgba(mix(col, [255, 255, 255], 0.08), 0.9));
        g.addColorStop(0.55, rgba(col, 0.5));
        g.addColorStop(1, rgba(col, 0));
        ctx.fillStyle = g;
        blob(ctx, x, y, r, t * (1.1 + k * 0.2), 0.08 + energy * 0.18, 1.3 + k * 1.7, 48);
        ctx.fill();
      });

      // the nucleus: a soft light at the centre that brightens with the voice
      ctx.globalCompositeOperation = "lighter";
      const coreR = SR * (0.16 + energy * 0.3);
      const core = ctx.createRadialGradient(c, c, 0, c, c, coreR * 1.8);
      core.addColorStop(0, `rgba(255,240,246,${0.28 + energy * 0.45})`);
      core.addColorStop(0.45, rgba(CORE, 0.1 + energy * 0.22));
      core.addColorStop(1, rgba(CORE, 0));
      ctx.fillStyle = core;
      ctx.beginPath();
      ctx.arc(c, c, coreR * 1.8, 0, Math.PI * 2);
      ctx.fill();

      // thinking: three sparks orbit the nucleus
      if (moodRef.current === "thinking") {
        for (let k = 0; k < 3; k++) {
          const a = spin * 2.2 + (k * Math.PI * 2) / 3;
          const sx = c + Math.cos(a) * SR * 0.52;
          const sy = c + Math.sin(a) * SR * 0.52;
          const sr = Math.max(1.5, size * 0.07);
          const sp = ctx.createRadialGradient(sx, sy, 0, sx, sy, sr);
          sp.addColorStop(0, "rgba(255,255,255,0.9)");
          sp.addColorStop(1, "rgba(255,255,255,0)");
          ctx.fillStyle = sp;
          ctx.beginPath();
          ctx.arc(sx, sy, sr, 0, Math.PI * 2);
          ctx.fill();
        }
      }
      ctx.globalCompositeOperation = "source-over";

      // glass: a soft highlight at the top left, a darker edge at the bottom
      const gloss = ctx.createLinearGradient(c, c - SR, c, c + SR);
      gloss.addColorStop(0, "rgba(255,255,255,0.28)");
      gloss.addColorStop(0.45, "rgba(255,255,255,0)");
      gloss.addColorStop(1, "rgba(30,0,40,0.22)");
      ctx.fillStyle = gloss;
      ctx.fillRect(c - SR * 1.5, c - SR * 1.5, SR * 3, SR * 3);
      ctx.restore();

      // a fine rim of light around the sphere
      const rim = ctx.createLinearGradient(c - SR, c - SR, c + SR, c + SR);
      rim.addColorStop(0, "rgba(255,255,255,0.55)");
      rim.addColorStop(0.5, "rgba(255,255,255,0.08)");
      rim.addColorStop(1, "rgba(255,255,255,0.25)");
      ctx.strokeStyle = rim;
      ctx.lineWidth = Math.max(0.75, size * 0.018);
      blob(ctx, c, c, SR, t * 1.2, edgeAmp, 0.7);
      ctx.stroke();

      raf = requestAnimationFrame(frame);
    };
    raf = requestAnimationFrame(frame);
    return () => cancelAnimationFrame(raf);
  }, [size]);

  const box = size * 1.8;
  return (
    <span className="jm-nucleus" style={{ width: size, height: size }} aria-hidden="true">
      <canvas ref={canvasRef} style={{ width: box, height: box, margin: -(box - size) / 2 }} />
    </span>
  );
}
