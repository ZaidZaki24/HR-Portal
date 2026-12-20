"use client";

/**
 * Boot splash — a cinematic cold-open shown on a full load/reload (~2.6s).
 *
 * Sequence: on a deep-plum ground the core IGNITES from a point of light, the
 * ripple rings and then the orbiting agents come online in turn, the NUCLEUS
 * wordmark reveals letter-by-letter, a percentage counter runs to 100, and the
 * whole frame exits with a push-through (scale + blur + fade) into the app.
 */

import * as React from "react";

const CSS = `
.nucleus-splash {
  position: fixed; inset: 0; z-index: 200;
  display: grid; place-items: center;
  background:
    radial-gradient(closest-side at 50% 40%, hsl(322 72% 32% / 0.55), transparent 70%),
    radial-gradient(140% 120% at 50% 46%, hsl(325 52% 12%), hsl(326 56% 5%));
  animation: nsplash-in .5s ease both;
}
.nucleus-splash.is-out {
  opacity: 0; transform: scale(1.06); filter: blur(6px);
  transition: opacity .7s ease, transform .7s cubic-bezier(.16,1,.3,1), filter .7s ease;
  pointer-events: none;
}
.nucleus-splash .ns-col { display: flex; flex-direction: column; align-items: center; }
.nucleus-splash .ns-atom {
  width: 184px; height: 184px;
  filter: drop-shadow(0 10px 30px hsl(322 80% 45% / 0.35));
}

/* Staged ignition */
.ns-core   { transform-box: fill-box; transform-origin: center;
             animation: ns-ignite .7s cubic-bezier(.34,1.5,.6,1) both; }
.ns-rings  { opacity: 0; animation: ns-fade .9s ease .35s forwards; }
.ns-orbits { opacity: 0; animation: ns-fade .8s ease .55s forwards; }
@keyframes ns-ignite { from { opacity: 0; transform: scale(.12); } to { opacity: 1; transform: scale(1); } }
@keyframes ns-fade   { from { opacity: 0; } to { opacity: 1; } }

.nucleus-splash .ns-word {
  margin-top: 30px; display: flex; font-weight: 600; font-size: 1.55rem;
  letter-spacing: .44em; padding-left: .44em; color: hsl(320 44% 90%);
}
.nucleus-splash .ns-letter {
  display: inline-block; opacity: 0;
  animation: ns-letter-in .5s cubic-bezier(.16,1,.3,1) both;
}
@keyframes ns-letter-in { from { opacity: 0; transform: translateY(.5em); } to { opacity: 1; transform: none; } }

.nucleus-splash .ns-track {
  margin-top: 24px; width: 190px; height: 2px; border-radius: 2px;
  background: hsl(0 0% 100% / 0.12); overflow: hidden;
  opacity: 0; animation: ns-fade .6s ease .9s forwards;
}
.nucleus-splash .ns-fill {
  height: 100%; border-radius: 2px;
  background: linear-gradient(90deg,#8b3fd6,#c21c74,#e5457f);
  transition: width .12s linear;
}
.nucleus-splash .ns-pct {
  margin-top: 13px; font-size: 12px; letter-spacing: .3em; padding-left: .3em;
  color: hsl(0 0% 100% / 0.5); font-variant-numeric: tabular-nums;
  opacity: 0; animation: ns-fade .6s ease 1s forwards;
}
@keyframes nsplash-in { from { opacity: 0; } to { opacity: 1; } }
@media (prefers-reduced-motion: reduce) {
  .ns-core, .ns-rings, .ns-orbits, .ns-letter, .ns-track, .ns-pct {
    animation-duration: .01ms !important; animation-delay: 0ms !important; opacity: 1 !important;
  }
  .nucleus-splash.is-out { transform: none; filter: none; }
}
`;

export function Splash() {
  const [pct, setPct] = React.useState(0);
  const [out, setOut] = React.useState(false);
  const [gone, setGone] = React.useState(false);

  React.useEffect(() => {
    const reduce = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    const DURATION = reduce ? 500 : 2100;
    const start = performance.now();
    let raf = 0;
    const tick = (now: number) => {
      const t = Math.min(1, (now - start) / DURATION);
      setPct(Math.round((1 - Math.pow(1 - t, 2)) * 100)); // ease-out
      if (t < 1) raf = requestAnimationFrame(tick);
      else {
        setTimeout(() => setOut(true), 260);
        setTimeout(() => {
          setGone(true);
          // Let the guided tour make its entrance right after the boot sequence.
          try { window.dispatchEvent(new CustomEvent("nucleus:splash-done")); } catch { /* */ }
        }, 820);
      }
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, []);

  if (gone) return null;

  return (
    <div className={`nucleus-splash${out ? " is-out" : ""}`} aria-hidden="true">
      <style dangerouslySetInnerHTML={{ __html: CSS }} />
      <div className="ns-col">
        <svg className="ns-atom" viewBox="0 0 120 120" role="img" aria-label="Nucleus">
          <defs>
            <linearGradient id="ns-g" x1="0" y1="0" x2="1" y2="1">
              <stop offset="0" stopColor="#8b3fd6" />
              <stop offset="0.55" stopColor="#c21c74" />
              <stop offset="1" stopColor="#e5457f" />
            </linearGradient>
            <filter id="ns-glow" x="-60%" y="-60%" width="220%" height="220%">
              <feGaussianBlur stdDeviation="1.8" result="b" />
              <feMerge><feMergeNode in="b" /><feMergeNode in="SourceGraphic" /></feMerge>
            </filter>
          </defs>

          {/* expanding ripple rings */}
          <g className="ns-rings">
            <circle cx="60" cy="60" r="40" fill="none" stroke="url(#ns-g)" strokeWidth="1">
              <animate attributeName="r" values="36;56;36" dur="3.2s" repeatCount="indefinite" />
              <animate attributeName="stroke-opacity" values="0.3;0;0.3" dur="3.2s" repeatCount="indefinite" />
            </circle>
            <circle cx="60" cy="60" r="40" fill="none" stroke="url(#ns-g)" strokeWidth="1">
              <animate attributeName="r" values="36;56;36" dur="3.2s" begin="-1.6s" repeatCount="indefinite" />
              <animate attributeName="stroke-opacity" values="0.3;0;0.3" dur="3.2s" begin="-1.6s" repeatCount="indefinite" />
            </circle>
          </g>

          {/* orbits + electrons (the agents), rotating slowly as a set */}
          <g className="ns-orbits">
            <g>
              <animateTransform attributeName="transform" type="rotate" from="0 60 60" to="360 60 60" dur="34s" repeatCount="indefinite" />
              {[0, 60, 120].map((deg, i) => (
                <g key={deg} transform={`rotate(${deg} 60 60)`}>
                  <path id={`ns-orb${i}`} d="M8,60 a52,20 0 1,0 104,0 a52,20 0 1,0 -104,0"
                    fill="none" stroke="url(#ns-g)" strokeWidth="2" strokeOpacity="0.85" />
                  <circle r="3.6" fill="url(#ns-g)" filter="url(#ns-glow)">
                    <animateMotion dur={`${2.4 + i * 0.5}s`} begin={`${-i * 0.8}s`} repeatCount="indefinite">
                      <mpath href={`#ns-orb${i}`} />
                    </animateMotion>
                  </circle>
                </g>
              ))}
            </g>
          </g>

          {/* pulsing core — ignites first */}
          <g className="ns-core">
            <circle cx="60" cy="60" r="12" fill="url(#ns-g)" opacity="0.18">
              <animate attributeName="r" values="11;15;11" dur="1.9s" repeatCount="indefinite" />
            </circle>
            <circle cx="60" cy="60" r="7.5" fill="url(#ns-g)" filter="url(#ns-glow)">
              <animate attributeName="r" values="7;8.6;7" dur="1.9s" repeatCount="indefinite" />
            </circle>
          </g>
        </svg>

        <div className="ns-word">
          {"NUCLEUS".split("").map((c, i) => (
            <span key={i} className="ns-letter" style={{ animationDelay: `${0.72 + i * 0.06}s` }}>{c}</span>
          ))}
        </div>
        <div className="ns-track"><div className="ns-fill" style={{ width: `${pct}%` }} /></div>
        <div className="ns-pct">{pct}%</div>
      </div>
    </div>
  );
}
