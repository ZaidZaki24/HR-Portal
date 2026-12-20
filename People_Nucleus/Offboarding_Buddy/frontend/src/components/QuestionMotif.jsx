import React from "react";
import { motion, useReducedMotion } from "framer-motion";

/**
 * A figure for the idea behind each question — one per topic, all fourteen
 * distinct in FORM, not just in colour: a decision forks, a fuse burns to its
 * tipping point, a search scans a grid, a scale tips, load stacks up, a
 * relationship is a link carrying pulses, belonging is a cluster with someone
 * drifting out of it, growth climbs, a recommendation swings a needle,
 * engagement decays across six months, what's-next runs to a horizon, raising
 * something sends a signal that may not come back, and looking back closes a
 * ring.
 *
 * Each one moves continuously. This is the only element in the content pane
 * allowed to do that, because here the motion is the content.
 */

const W = 260;
const H = 130;
const MID = H / 2;

const AQUA = "#10B981";
const AQUA_HI = "#34D399";
const CORAL = "#B5122E";
const MARIGOLD = "#F59E0B";
const VIOLET = "#760A4E";
const FAINT = "rgba(100, 116, 139, 0.22)";
const FAINT_HI = "rgba(100, 116, 139, 0.42)";

const spin = (duration, delay = 0) => ({ duration, delay, repeat: Infinity, ease: "linear" });
const breathe = (duration, delay = 0) => ({
  duration,
  delay,
  repeat: Infinity,
  repeatType: "reverse",
  ease: "easeInOut"
});

/** A comet of light running along any path — dash total is fixed at 216 so the
 *  offset animation loops seamlessly whatever the path length. */
function Flow({ d, color, dur = 2.4, delay = 0, width = 3, still }) {
  if (still) return null;
  return (
    <motion.path
      d={d}
      stroke={color}
      strokeWidth={width}
      fill="none"
      strokeLinecap="round"
      strokeDasharray="20 196"
      animate={{ strokeDashoffset: [216, 0] }}
      transition={spin(dur, delay)}
    />
  );
}

/* 1 · primary — the decision itself: one road in, two out, one of them taken. */
function Fork({ still }) {
  const up = `M96 ${MID} C142 ${MID} 152 28 244 28`;
  const down = `M96 ${MID} C142 ${MID} 152 102 244 102`;
  return (
    <>
      <path d={`M16 ${MID} H96`} stroke={FAINT_HI} strokeWidth="2.5" strokeLinecap="round" fill="none" />
      <path d={up} stroke={CORAL} strokeWidth="2.5" fill="none" strokeLinecap="round" />
      <path d={down} stroke={FAINT} strokeWidth="2" fill="none" strokeLinecap="round" strokeDasharray="5 8" />
      <Flow d={up} color="#F9A8BE" dur={2.2} still={still} />
      <motion.circle
        cx="96" cy={MID} r="6" fill={CORAL}
        initial={{ r: 6 }}
        animate={still ? { r: 6 } : { r: [6, 8.5, 6] }}
        transition={breathe(1.6)}
      />
      <circle cx="244" cy="28" r="4" fill={CORAL} />
    </>
  );
}

/* 2 · timeline — how long it had been building, and the moment it snapped. */
function Fuse({ still }) {
  const ticks = Array.from({ length: 15 }, (_, i) => 18 + i * 16);
  return (
    <>
      <path d={`M16 ${MID} H244`} stroke={FAINT} strokeWidth="2" strokeLinecap="round" fill="none" />
      {ticks.map((x, i) => (
        <line key={i} x1={x} y1={MID - 7} x2={x} y2={MID + 7} stroke={FAINT} strokeWidth="2" strokeLinecap="round" />
      ))}
      <motion.path
        d={`M16 ${MID} H186`}
        stroke={MARIGOLD}
        strokeWidth="3.5"
        strokeLinecap="round"
        fill="none"
        pathLength={1}
        animate={still ? { pathLength: 1 } : { pathLength: [0, 1, 1] }}
        transition={{ duration: 3.4, times: [0, 0.72, 1], repeat: Infinity, ease: "easeInOut" }}
      />
      {/* the tipping point */}
      <motion.circle
        cx="186" cy={MID} r="7" fill={CORAL}
        animate={still ? { scale: 1, opacity: 1 } : { scale: [0, 0, 1.5, 1], opacity: [0, 0, 1, 1] }}
        transition={{ duration: 3.4, times: [0, 0.7, 0.82, 1], repeat: Infinity, ease: "easeOut" }}
        style={{ transformOrigin: `186px ${MID}px` }}
      />
      {!still &&
        [0, 1, 2].map(i => (
          <motion.circle
            key={i} cx="186" cy={MID} r="7" fill="none" stroke={CORAL} strokeWidth="2"
            animate={{ scale: [0, 0, 2.6], opacity: [0, 0.9, 0] }}
            transition={{ duration: 3.4, times: [0, 0.72, 1], repeat: Infinity, ease: "easeOut", delay: i * 0.12 }}
            style={{ transformOrigin: `186px ${MID}px` }}
          />
        ))}
    </>
  );
}

/* 3 · internal — looking across the company for somewhere else to go. */
function Scan({ still }) {
  const cells = [];
  for (let r = 0; r < 3; r++) for (let c = 0; c < 6; c++) cells.push({ x: 22 + c * 37, y: 26 + r * 30, i: r * 6 + c });
  return (
    <>
      {cells.map(({ x, y, i }) => (
        <motion.rect
          key={i} x={x} y={y} width="26" height="20" rx="5"
          fill={i === 10 ? VIOLET : "none"}
          stroke={i === 10 ? VIOLET : FAINT}
          strokeWidth="2"
          animate={still ? {} : { opacity: [0.4, 1, 0.4] }}
          transition={breathe(2.6, (i % 6) * 0.18)}
        />
      ))}
      {!still && (
        <motion.rect
          y="18" width="4" height={H - 36} rx="2" fill={VIOLET}
          animate={{ x: [16, 240], opacity: [0, 0.85, 0.85, 0] }}
          transition={{ duration: 3.2, repeat: Infinity, ease: "easeInOut", times: [0, 0.15, 0.85, 1] }}
        />
      )}
    </>
  );
}

/* 4 · retention — what would it have taken; the balance that never tipped back. */
function Scale({ still }) {
  return (
    <>
      {/* Fulcrum stays put while the beam moves — without it the tilting beam
          reads as a stray diagonal rather than as a balance. */}
      <path d={`M${W / 2} ${MID + 4} L${W / 2 - 16} ${MID + 34} H${W / 2 + 16} Z`} fill={FAINT_HI} />
      <path d={`M${W / 2 - 30} ${MID + 34} H${W / 2 + 30}`} stroke={FAINT_HI} strokeWidth="3" strokeLinecap="round" />
      <motion.g
        animate={still ? { rotate: -9 } : { rotate: [-12, 8, -12] }}
        transition={breathe(3.2)}
        style={{ transformOrigin: `${W / 2}px ${MID}px` }}
      >
        <path d={`M52 ${MID} H208`} stroke={FAINT_HI} strokeWidth="3.5" strokeLinecap="round" fill="none" />
        <circle cx="52" cy={MID} r="17" fill={CORAL} opacity="0.92" />
        <circle cx="208" cy={MID} r="12" fill="none" stroke={AQUA} strokeWidth="3.5" />
      </motion.g>
    </>
  );
}

/* 5 · job — the day-to-day: load, stacking up unevenly. */
function Load({ still }) {
  const bars = [
    { x: 30, h: 42, c: FAINT },
    { x: 68, h: 74, c: FAINT },
    { x: 106, h: 96, c: CORAL },
    { x: 144, h: 58, c: FAINT },
    { x: 182, h: 80, c: FAINT },
    { x: 220, h: 34, c: FAINT }
  ];
  return (
    <>
      <path d={`M16 112 H244`} stroke={FAINT} strokeWidth="2" strokeLinecap="round" fill="none" />
      {bars.map((b, i) => (
        <motion.rect
          key={i} x={b.x} width="22" rx="6" fill={b.c}
          initial={{ y: 112 - b.h * 0.55, height: b.h * 0.55 }}
          animate={still ? { y: 112 - b.h, height: b.h } : { y: [112 - b.h * 0.55, 112 - b.h], height: [b.h * 0.55, b.h] }}
          transition={breathe(1.6 + i * 0.22)}
        />
      ))}
    </>
  );
}

/* 6 · env — the place and the ways of working, circling around you. */
function Orbit({ still }) {
  const rings = [{ r: 26, c: AQUA, dur: 9 }, { r: 42, c: VIOLET, dur: 14 }, { r: 58, c: MARIGOLD, dur: 20 }];
  return (
    <>
      {rings.map((ring, i) => {
        /* Orbit by animating the dot's own coordinates rather than rotating a
           wrapping <g>. The group-rotate version silently never applied here and
           left all three dots parked at 0° in a row. Twelve 30° samples read as
           a smooth circle at this size. Staggered starts so they never queue. */
        const from = i * 120;
        const dir = i % 2 ? -1 : 1;
        const steps = Array.from({ length: 13 }, (_, k) => ((from + dir * 30 * k) * Math.PI) / 180);
        const cx = steps.map(a => W / 2 + ring.r * Math.cos(a));
        const cy = steps.map(a => MID + ring.r * Math.sin(a));
        return (
          <g key={i}>
            <circle cx={W / 2} cy={MID} r={ring.r} fill="none" stroke={FAINT} strokeWidth="1.5" strokeDasharray="3 6" />
            <motion.circle
              r="5.5"
              fill={ring.c}
              initial={{ cx: cx[0], cy: cy[0] }}
              animate={still ? { cx: cx[0], cy: cy[0] } : { cx, cy }}
              transition={spin(ring.dur)}
            />
          </g>
        );
      })}
      <circle cx={W / 2} cy={MID} r="7" fill={FAINT_HI} />
    </>
  );
}

/* 7 · manager — two people, and what did or didn't travel between them. */
function Link({ still }) {
  const line = `M78 ${MID} H182`;
  return (
    <>
      <circle cx="56" cy={MID} r="20" fill="none" stroke={FAINT_HI} strokeWidth="2.5" />
      <circle cx="204" cy={MID} r="20" fill="none" stroke={AQUA} strokeWidth="3" />
      <path d={line} stroke={FAINT} strokeWidth="2" strokeDasharray="4 7" fill="none" />
      <Flow d={line} color={AQUA_HI} dur={1.9} width={4} still={still} />
      <Flow d={line} color={AQUA_HI} dur={1.9} delay={0.95} width={4} still={still} />
      <motion.circle
        cx="204" cy={MID} r="9" fill={AQUA}
        animate={still ? {} : { opacity: [0.35, 1, 0.35] }}
        transition={breathe(1.9)}
      />
    </>
  );
}

/* 8 · team — the group, and the distance of the one drifting out of it. */
function Cluster({ still }) {
  const dots = [[104, 44], [136, 36], [162, 54], [148, 82], [114, 78], [88, 62]];
  return (
    <>
      {dots.map(([x, y], i) => (
        <motion.circle
          key={i} cx={x} cy={y} r="8" fill={AQUA} opacity="0.55"
          initial={{ cx: x, cy: y }}
          animate={still ? { cx: x, cy: y } : { cx: [x, x + (i % 2 ? 4 : -4), x], cy: [y, y + (i % 3 ? -3 : 3), y] }}
          transition={breathe(3 + i * 0.3)}
        />
      ))}
      <path d="M176 62 H206" stroke={FAINT} strokeWidth="2" strokeDasharray="3 6" fill="none" />
      <motion.circle
        cy="62" r="9" fill="none" stroke={CORAL} strokeWidth="3"
        initial={{ cx: 212 }}
        animate={still ? { cx: 222 } : { cx: [212, 236, 212] }}
        transition={breathe(3.6)}
      />
    </>
  );
}

/* 9 · growth — whether there was a way up from here. */
function Climb({ still }) {
  const steps = [
    [26, 100, 46], [72, 82, 46], [118, 64, 46], [164, 46, 46], [210, 28, 40]
  ];
  return (
    <>
      {steps.map(([x, y, w], i) => (
        <rect key={i} x={x} y={y} width={w} height="8" rx="4" fill={i === steps.length - 1 ? AQUA : FAINT} />
      ))}
      <motion.circle
        r="7" fill={AQUA_HI}
        initial={{ cx: 46, cy: 90 }}
        animate={
          still
            ? { cx: 230, cy: 18 }
            : { cx: [46, 92, 138, 184, 230, 46], cy: [90, 72, 54, 36, 18, 90] }
        }
        transition={{ duration: 4.4, repeat: Infinity, ease: "easeInOut", times: [0, 0.22, 0.44, 0.66, 0.88, 1] }}
      />
    </>
  );
}

/* 10 · recommend — would you tell a friend to come here. */
function Gauge({ still }) {
  // Needle reaches most of the way to the arc; at 62px against a 90px radius it
  // read as a detached tick floating inside the dial.
  const R = 78;
  const CY = 106;
  const arc = `M${W / 2 - R} ${CY} A ${R} ${R} 0 0 1 ${W / 2 + R} ${CY}`;
  return (
    <>
      <path d={arc} stroke={FAINT} strokeWidth="10" fill="none" strokeLinecap="round" />
      <motion.path
        d={arc}
        stroke={MARIGOLD}
        strokeWidth="10"
        fill="none"
        strokeLinecap="round"
        pathLength={1}
        animate={still ? { pathLength: 0.62 } : { pathLength: [0.14, 0.84, 0.14] }}
        transition={breathe(3.4)}
      />
      <motion.line
        x1={W / 2} y1={CY} x2={W / 2} y2={CY - R + 12}
        stroke={CORAL} strokeWidth="4" strokeLinecap="round"
        animate={still ? { rotate: 22 } : { rotate: [-66, 60, -66] }}
        transition={breathe(3.4)}
        style={{ transformOrigin: `${W / 2}px ${CY}px` }}
      />
      <circle cx={W / 2} cy={CY} r="8" fill={CORAL} />
    </>
  );
}

/* 11 · engagement — the last six months, losing height. */
function Decay({ still }) {
  const pts = [[26, 40], [70, 52], [114, 46], [158, 74], [202, 88], [240, 100]];
  const d = pts.map((p, i) => `${i ? "L" : "M"}${p[0]} ${p[1]}`).join(" ");
  return (
    <>
      <path d={`M16 112 H244`} stroke={FAINT} strokeWidth="2" strokeLinecap="round" fill="none" />
      <path d={d} stroke={FAINT_HI} strokeWidth="2.5" fill="none" strokeLinecap="round" strokeLinejoin="round" />
      <Flow d={d} color={CORAL} dur={2.8} width={4} still={still} />
      {pts.map(([x, y], i) => (
        <motion.circle
          key={i} cx={x} cy={y} r="5.5"
          fill={i > 2 ? CORAL : AQUA}
          initial={{ r: 5.5 }}
          animate={still ? { r: 5.5 } : { r: [4.5, 6.5, 4.5] }}
          transition={breathe(2.2, i * 0.22)}
        />
      ))}
    </>
  );
}

/* 12 · destination — the road out, and what's at the end of it. */
function Road({ still }) {
  return (
    <>
      <path d={`M10 118 L112 22`} stroke={FAINT} strokeWidth="2" fill="none" strokeLinecap="round" />
      <path d={`M250 118 L148 22`} stroke={FAINT} strokeWidth="2" fill="none" strokeLinecap="round" />
      {/* Chevrons run UP the road and shrink toward the vanishing point — the
          question is where they're going, so the movement is away, not toward. */}
      {[0, 1, 2].map(i => (
        <motion.path
          key={i}
          d={`M${W / 2 - 22} 16 L${W / 2} 0 L${W / 2 + 22} 16`}
          stroke={MARIGOLD} strokeWidth="3.5" fill="none" strokeLinecap="round" strokeLinejoin="round"
          animate={
            still
              ? { y: 100 - i * 26, opacity: 1, scale: 1 }
              : { y: [104, 24], opacity: [0, 1, 0], scale: [1.15, 0.4] }
          }
          transition={{ duration: 2.6, delay: i * 0.85, repeat: Infinity, ease: "easeOut" }}
          style={{ transformOrigin: `${W / 2}px 8px` }}
        />
      ))}
      <motion.circle
        cx={W / 2} cy="18" r="7" fill={AQUA_HI}
        initial={{ r: 7, opacity: 1 }}
        animate={still ? { r: 7, opacity: 1 } : { r: [5, 9, 5], opacity: [0.6, 1, 0.6] }}
        transition={breathe(2)}
      />
    </>
  );
}

/* 13 · raised — you said something; whether anything came back. */
function Signal({ still }) {
  return (
    <>
      <circle cx="56" cy={MID} r="11" fill={VIOLET} />
      {!still &&
        [0, 1, 2].map(i => (
          <motion.circle
            key={i} cx="56" cy={MID} r="11" fill="none" stroke={VIOLET} strokeWidth="2.5"
            animate={{ scale: [1, 5.2], opacity: [0.85, 0] }}
            transition={{ duration: 3, delay: i * 1, repeat: Infinity, ease: "easeOut" }}
            style={{ transformOrigin: `56px ${MID}px` }}
          />
        ))}
      <circle cx="212" cy={MID} r="13" fill="none" stroke={FAINT_HI} strokeWidth="2.5" strokeDasharray="4 6" />
      {/* the reply, when there is one */}
      <motion.circle
        cx="212" cy={MID} r="6" fill={MARIGOLD}
        animate={still ? { opacity: 1 } : { opacity: [0, 0, 1, 0] }}
        transition={{ duration: 6, times: [0, 0.55, 0.72, 1], repeat: Infinity, ease: "easeInOut" }}
      />
    </>
  );
}

/* 14 · closing — the whole of it, coming round. */
function Rings({ still }) {
  return (
    <>
      {[52, 38, 24].map((r, i) => (
        <motion.circle
          key={r} cx={W / 2} cy={MID} r={r}
          fill="none"
          stroke={[AQUA, VIOLET, CORAL][i]}
          strokeWidth="3"
          strokeLinecap="round"
          pathLength={1}
          animate={still ? { pathLength: 1, opacity: 1 } : { pathLength: [0, 1, 1], opacity: [0.25, 1, 0.25] }}
          transition={{ duration: 4.2, delay: i * 0.45, repeat: Infinity, ease: "easeInOut" }}
          style={{ transformOrigin: `${W / 2}px ${MID}px`, rotate: -90 }}
        />
      ))}
      <motion.circle
        cx={W / 2} cy={MID} r="7" fill={AQUA_HI}
        animate={still ? {} : { scale: [0.7, 1.25, 0.7] }}
        transition={breathe(2.1)}
        style={{ transformOrigin: `${W / 2}px ${MID}px` }}
      />
    </>
  );
}

/* One figure per topic — all fourteen different. */
const BY_TOPIC = {
  primary: Fork,
  timeline: Fuse,
  internal: Scan,
  retention: Scale,
  job: Load,
  env: Orbit,
  manager: Link,
  team: Cluster,
  growth: Climb,
  recommend: Gauge,
  engagement: Decay,
  destination: Road,
  raised: Signal,
  closing: Rings
};

/* Falls back through phase, so an unrecognised topic still gets a sane figure. */
const BY_PHASE = { why: Fork, work: Load, people: Link, growth: Climb, next: Road };

export default function QuestionMotif({ topicKey, phaseKey }) {
  const reduce = useReducedMotion();
  const Figure = BY_TOPIC[topicKey] || BY_PHASE[phaseKey] || Fork;

  return (
    <svg className="h-[130px] w-[260px] overflow-visible" viewBox={`0 0 ${W} ${H}`} role="img" aria-hidden="true" focusable="false">
      <Figure still={reduce} />
    </svg>
  );
}
