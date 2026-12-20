import React, { useEffect, useRef } from "react";
import { useReducedMotion } from "framer-motion";

/**
 * DockWaveform — A sleek audio visualizer dock matching the Perspective AI Agent reference.
 *
 * It renders ~20 vertical rounded bars with a vibrant purple-to-magenta gradient.
 * When listening, it reads real-time microphone frequencies from the AudioAnalyser node.
 * When Jazzmin speaks or in ambient/thinking states, it generates smooth wave pulses.
 */
const BARS = 20;
const REST_H = 4;
const MAX_H = 26;

// JazzWorld logo colours: blush at the edges, red to maroon inward, white-hot centre, on the plum dock.
const BAR_COLORS = [
  "#FFC2CF",
  "#FBB6C8",
  "#F27C9D",
  "#E8517D",
  "#E02224",
  "#B5122E",
  "#960E42",
  "#E02224",
  "#FFDDE6",
  "#FFFFFF",
  "#FFDDE6",
  "#E02224",
  "#960E42",
  "#B5122E",
  "#E02224",
  "#E8517D",
  "#F27C9D",
  "#FBB6C8",
  "#FFC2CF",
  "#FBB6C8"
];

export default function DockWaveform({ state = "idle", analyser = null }) {
  const reduce = useReducedMotion();
  const barsRef = useRef([]);
  const rafRef = useRef(null);

  useEffect(() => {
    const bars = barsRef.current;
    const mid = (BARS - 1) / 2;

    const flatten = () => {
      bars.forEach((el, i) => {
        if (el) {
          // Slight curve even at rest for a natural organic feel
          const baseH = REST_H + Math.sin((i / (BARS - 1)) * Math.PI) * 2;
          el.style.height = `${baseH}px`;
        }
      });
    };

    if (reduce || state === "unsupported") {
      flatten();
      return undefined;
    }

    // Centered bell-curve falloff
    const falloff = i => 1 - Math.pow(Math.abs(i - mid) / (mid + 1), 1.6) * 0.45;

    let data = null;
    if (state === "listening" && analyser) {
      data = new Uint8Array(analyser.frequencyBinCount);
    }

    const start = performance.now();

    function frame(now) {
      const t = (now - start) / 1000;

      if (state === "listening" && analyser && data) {
        analyser.getByteFrequencyData(data);
        const step = Math.max(1, Math.floor(data.length / (mid + 1)));

        bars.forEach((el, i) => {
          if (!el) return;
          const idx = Math.min(data.length - 1, Math.round(Math.abs(i - mid) * step));
          const v = (data[idx] || 0) / 255;
          // Organic breath so quiet ambient room still shows subtle life
          const breath = 0.35 + 0.35 * Math.sin(t * 3.2 + i * 0.35);
          const amp = Math.min(1, 0.12 * breath + v * 1.25);
          const h = REST_H + amp * (MAX_H - REST_H) * falloff(i);
          el.style.height = `${Math.max(REST_H, h)}px`;
        });
      } else if (state === "speaking") {
        // Dynamic speech cadence wave when Jazzmin speaks
        bars.forEach((el, i) => {
          if (!el) return;
          const d = i - mid;
          const wave =
            Math.sin(t * 6.5 - d * 0.42) * 0.52 +
            Math.sin(t * 9.8 + d * 0.28) * 0.34 +
            Math.sin(t * 4.1 + d * 0.55) * 0.2;
          const amp = Math.min(1, Math.abs(wave) * 0.85);
          const h = REST_H + amp * (MAX_H - REST_H) * 0.82 * falloff(i);
          el.style.height = `${Math.max(REST_H, h)}px`;
        });
      } else if (state === "thinking" || state === "transcribing") {
        // Smooth travelling wave while thinking
        bars.forEach((el, i) => {
          if (!el) return;
          const wave = Math.sin(t * 5.2 - i * 0.45);
          const amp = Math.max(0, wave) * 0.65;
          const h = REST_H + amp * (MAX_H - REST_H) * 0.6 * falloff(i);
          el.style.height = `${Math.max(REST_H, h)}px`;
        });
      } else {
        // Idle ambient breath
        bars.forEach((el, i) => {
          if (!el) return;
          const wave = Math.sin(t * 1.8 - (i - mid) * 0.2);
          const amp = 0.15 + Math.abs(wave) * 0.25;
          const h = REST_H + amp * 8 * falloff(i);
          el.style.height = `${Math.max(REST_H, h)}px`;
        });
      }

      rafRef.current = requestAnimationFrame(frame);
    }

    rafRef.current = requestAnimationFrame(frame);
    return () => {
      if (rafRef.current) cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
      flatten();
    };
  }, [state, analyser, reduce]);

  return (
    <div className={`flex h-8 items-center gap-[3px] is-${state}`} aria-hidden="true" title="Audio Activity">
      {Array.from({ length: BARS }).map((_, i) => (
        <span
          key={i}
          className="w-[3px] rounded-full transition-[height] duration-75"
          ref={el => (barsRef.current[i] = el)}
          style={{
            backgroundColor: BAR_COLORS[i % BAR_COLORS.length],
            boxShadow: `0 0 5px ${BAR_COLORS[i % BAR_COLORS.length]}88`,
            height: `${REST_H}px`
          }}
        />
      ))}
    </div>
  );
}
