"use client";

/**
 * The Nucleus House: a cutaway building where each room is one area of
 * Nucleus and the agents are the staff inside it.
 *
 *  - Room light is the room's status (green Ready, amber Needs attention, red
 *    Unavailable). Rooms with no agent use a warm neutral light unless
 *    something failed there.
 *  - Every assistant wears a tag: Busy (and it walks), Free, Check (something
 *    needs a look), Down (can't work) or Off. A busy room's sign says what the
 *    assistant is doing. Click an assistant to open everything about it.
 *  - People who acted in a room in the last 24 hours stand in it, one figure
 *    per role (HR, Mgr, HOD, Emp, Admin), with how many people.
 *  - One pipe runs through the hiring rooms in hiring order (Planning, Posting,
 *    Pipeline, Interview, Culture Quotient, Panel) and carries a slow flow.
 *
 * Every room is a button. Reduced motion stops all movement.
 * The house keeps its night palette in light and dark mode, like an illustration.
 */
import * as React from "react";
import type { AgentHealth, AgentStatus, Room } from "@/components/activity/types";
import { GLOW, STATUS } from "@/components/activity/status";

const C = {
  sky1: "#1A0915", sky2: "#2B0F22", wall: "#2A0F22", room: "#341529", roomTop: "#43203A",
  slab: "#5A0B2E", trim: "#880939", ink: "#F7E9EF", soft: "#CDAEBE", faint: "#8E6B80",
  desk: "#5B2A47", screen: "#7A3E62", warm: "#F3CF9A", ground: "#12050D",
};

// Room boxes (x, y, w, h) in a 1200 x 840 drawing. Floors top to bottom.
const H = 140;
const FLOOR_Y = [656, 504, 352, 200]; // floor index -> top y
const GEO: Record<string, { x: number; w: number; f: number }> = {
  control: { x: 80, w: 370, f: 3 }, alex: { x: 450, w: 310, f: 3 }, marketplace: { x: 760, w: 360, f: 3 },
  planning: { x: 80, w: 520, f: 2 }, studio: { x: 600, w: 520, f: 2 },
  cq: { x: 80, w: 300, f: 1 }, interviews: { x: 380, w: 370, f: 1 }, pipeline: { x: 750, w: 370, f: 1 },
  panel: { x: 80, w: 480, f: 0 }, people: { x: 560, w: 560, f: 0 },
};
const box = (key: string) => {
  const g = GEO[key];
  return g ? { x: g.x, y: FLOOR_Y[g.f], w: g.w, h: H } : null;
};

// The hiring flow, just under each ceiling: Planning -> Posting studio (left to
// right), down into the Pipeline hall, through Interview and Culture Quotient
// (right to left), and down into the Panel room.
const P = (f: number) => FLOOR_Y[f] + 12;
const PIPE = `M 90 ${P(2)} H 1100 V ${P(1)} H 90 V ${P(0)} H 520`;

function roomLight(room: Room, agents: AgentHealth[]): string {
  if (!agents.length) return room.last_24h.failed ? GLOW.needs_attention : C.warm;
  if (agents.every((a) => !a.enabled)) return GLOW.off;
  return GLOW[room.status];
}

const ROLE_SHORT: Record<string, string> = {
  admin: "Admin", hr: "HR", line_manager: "Mgr", hod: "HOD", employee: "Emp", approver: "Appr", other: "Other",
};

export function HouseScene({
  rooms, agents, selected, onOpen, onOpenAgent, overall,
}: {
  rooms: Room[];
  agents: AgentHealth[];
  selected?: string | null;
  onOpen: (roomKey: string) => void;
  onOpenAgent?: (agentId: string) => void;
  overall: AgentStatus;
}) {
  const byId = React.useMemo(() => new Map(agents.map((a) => [a.id, a])), [agents]);
  return (
    <svg viewBox="0 0 1200 840" className="block h-auto w-full select-none" role="group"
      aria-label="The Nucleus house. Each room is an area of Nucleus; open a room to see its assistants and trail.">
      <style>{CSS}</style>
      <defs>
        <linearGradient id="nh-sky" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor={C.sky1} /><stop offset="1" stopColor={C.sky2} />
        </linearGradient>
        <linearGradient id="nh-wall" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor={C.roomTop} /><stop offset="1" stopColor={C.room} />
        </linearGradient>
        {Object.entries({ ...GLOW, warm: C.warm }).map(([k, col]) => (
          <radialGradient key={k} id={`nh-light-${k}`} cx="0.5" cy="0" r="0.9">
            <stop offset="0" stopColor={col} stopOpacity="0.42" />
            <stop offset="0.55" stopColor={col} stopOpacity="0.08" />
            <stop offset="1" stopColor={col} stopOpacity="0" />
          </radialGradient>
        ))}
      </defs>

      {/* sky and ground */}
      <rect x="0" y="0" width="1200" height="840" rx="28" fill="url(#nh-sky)" />
      <rect x="0" y="796" width="1200" height="44" fill={C.ground} />

      {/* roof, with a round window lit by the overall status */}
      <polygon points="40,206 600,46 1160,206" fill="#3A0A20" />
      <polyline points="40,206 600,46 1160,206" fill="none" stroke={C.trim} strokeWidth="9" strokeLinejoin="round" />
      <circle cx="600" cy="140" r="24" fill={C.wall} stroke={C.trim} strokeWidth="5" />
      <circle cx="600" cy="140" r="14" fill={GLOW[overall]} className="nh-breathe" />
      <text x="600" y="190" textAnchor="middle" className="nh-sign" fontSize="17" fill={C.soft}>Nucleus</text>

      {/* building shell and floor slabs */}
      <rect x="70" y="196" width="1060" height="604" fill={C.wall} />
      {FLOOR_Y.map((y) => <rect key={y} x="70" y={y + H} width="1060" height="12" fill={C.slab} />)}

      {/* rooms */}
      {rooms.map((room) => {
        const b = box(room.key);
        if (!b) return null;
        const ags = room.agents.map((id) => byId.get(id)).filter(Boolean) as AgentHealth[];
        const light = roomLight(room, ags);
        const lightId = !ags.length ? (room.last_24h.failed ? "needs_attention" : "warm")
          : ags.every((a) => !a.enabled) ? "off" : room.status;
        const problems = ags.reduce((n, a) => n + a.problems.length, 0);
        const state = !ags.length ? (room.last_24h.failed ? "something failed here" : "people only")
          : ags.every((a) => !a.enabled) ? "switched off" : STATUS[room.status].label.toLowerCase();
        const busy = ags.find((a) => a.busy);
        // People figures: one per role, as many as fit beside the assistants
        // (each assistant and its tag needs about 85 px, each figure 58 px).
        const slots = Math.max(1, Math.min(3, Math.floor((b.w - 70 - ags.length * 85) / 58)));
        const groups = room.people.by_role;
        const figs = groups.length > slots
          ? [...groups.slice(0, slots - 1), { role: "more", label: "", people: groups.slice(slots - 1).reduce((n, g) => n + g.people, 0), actions: 0 }]
          : groups;
        const maxChars = Math.floor((b.w - 48 - (figs.length ? figs.length * 58 + 10 : 0)) / 6.6);
        return (
          <g key={room.key} role="button" tabIndex={0} className="nh-room"
            data-selected={selected === room.key || undefined}
            aria-label={`${room.name}: ${state}. ${ags.length} assistant${ags.length === 1 ? "" : "s"}, `
              + `${room.last_24h.events} actions in the last 24 hours${problems ? `, ${problems} problem${problems === 1 ? "" : "s"}` : ""}. Open`}
            onClick={() => onOpen(room.key)}
            onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); onOpen(room.key); } }}>
            <rect x={b.x} y={b.y} width={b.w} height={b.h} fill="url(#nh-wall)" />
            <rect x={b.x} y={b.y} width={b.w} height={b.h} fill={`url(#nh-light-${lightId})`} className="nh-glow" />
            {/* lamp */}
            <rect x={b.x + b.w / 2 - 22} y={b.y} width="44" height="5" rx="2.5" fill={light} />
            <Furniture room={room.key} b={b} />
            {/* wall sign */}
            <text x={b.x + 24} y={b.y + 44} className="nh-sign" fontSize="19" fill={C.ink}>{room.name}</text>
            <text x={b.x + 24} y={b.y + 63} fontSize="12.5" fill={busy ? "#F49BBE" : C.soft} fontWeight={busy ? 700 : 400}>
              {busy ? clip(`Busy: ${busy.current_task?.task || "working"}`, maxChars) : <>
                {room.last_24h.events ? `${room.last_24h.events} action${room.last_24h.events === 1 ? "" : "s"} today` : "Quiet today"}
                {room.last_24h.failed > 0 && (
                  <tspan fill="#FF8A80" fontWeight="700">{`  ·  ${room.last_24h.failed} failed`}</tspan>
                )}
              </>}
            </text>
            {/* people who acted here today, one figure per role */}
            {figs.map((g, i) => (
              <Person key={g.role} x={b.x + b.w - 40 - i * 58} y={b.y + b.h}
                label={g.role === "more" ? `+${g.people}` : `${ROLE_SHORT[g.role] || "Other"} ${g.people}`} />
            ))}
            {/* agents */}
            {ags.map((a, i) => {
              // Left of the people, leaving room for the last assistant's tag.
              const left = b.x + 50;
              const right = b.x + b.w - 96 - figs.length * 58;
              const x = ags.length === 1 ? (left + right) / 2 : left + ((right - left) * i) / (ags.length - 1);
              return <Bot key={a.id} agent={a} x={x} y={b.y + b.h} delay={i * 1.7} onOpen={onOpenAgent} />;
            })}
            <rect x={b.x + 2} y={b.y + 2} width={b.w - 4} height={b.h - 4} fill="none" rx="2" className="nh-outline" />
            <title>{`${room.name}. ${room.about}`}</title>
          </g>
        );
      })}

      {/* the hiring pipe, drawn over the rooms it runs through */}
      <path d={PIPE} fill="none" stroke={C.trim} strokeWidth="9" strokeLinecap="round" strokeLinejoin="round" opacity="0.95" />
      <path d={PIPE} fill="none" stroke="#F49BBE" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round"
        strokeDasharray="3 20" className="nh-flow" />

    </svg>
  );
}

const TAG: Record<AgentStatus, string> = { working: "Busy", ready: "Free", needs_attention: "Check", unavailable: "Down" };

function clip(t: string, n: number) {
  return t.length > n ? `${t.slice(0, Math.max(1, n - 1)).trimEnd()}…` : t;
}

function Bot({ agent, x, y, delay, onOpen }: {
  agent: AgentHealth; x: number; y: number; delay: number; onOpen?: (id: string) => void;
}) {
  const off = !agent.enabled;
  const col = off ? GLOW.off : GLOW[agent.status];
  const body = off ? "#9C8A95" : C.ink;
  const walking = agent.status === "working";
  const tag = off ? "Off" : TAG[agent.status];
  const tagW = tag.length * 7.4 + 14;
  return (
    <g transform={`translate(${x}, ${y - 6})`} opacity={off ? 0.6 : 1} className={onOpen ? "nh-bot" : undefined}
      onClick={onOpen ? (e) => { e.stopPropagation(); onOpen(agent.id); } : undefined}>
      {/* a wider invisible target, so the assistant is easy to click */}
      <rect x="-20" y="-72" width={40 + tagW} height="74" fill="transparent" />
      <g className={walking ? "nh-walk" : agent.status === "ready" ? "nh-idle" : undefined}
        style={{ animationDelay: `${delay}s` }}>
        {/* legs */}
        <rect x="-7" y="-10" width="5" height="10" rx="2" fill={body} className={walking ? "nh-leg-a" : undefined} />
        <rect x="2" y="-10" width="5" height="10" rx="2" fill={body} className={walking ? "nh-leg-b" : undefined} />
        {/* body and head */}
        <rect x="-11" y="-32" width="22" height="23" rx="7" fill={body} />
        <rect x="-13" y="-52" width="26" height="19" rx="7" fill={body} />
        <rect x="-9" y="-47" width="18" height="8" rx="4" fill={col} />
        <line x1="0" y1="-52" x2="0" y2="-60" stroke={body} strokeWidth="2.5" />
        <circle cx="0" cy="-62" r="3.2" fill={col} className={agent.status === "ready" ? "nh-blink" : undefined} />
        {/* its status, beside the head: Busy / Free / Check / Down / Off */}
        <g transform="translate(16,-66)" className={agent.status === "needs_attention" || agent.status === "unavailable" ? "nh-pulse" : undefined}>
          <rect x="0" y="0" width={tagW} height="17" rx="8.5" fill={col} stroke="#2A0F22" strokeWidth="1.5" />
          <text x={tagW / 2} y="12.3" textAnchor="middle" fontSize="11" fontWeight="800" fill="#2A0F22">{tag}</text>
        </g>
      </g>
      <title>{`${agent.plain_name}: ${off ? "switched off" : STATUS[agent.status].label}. ${agent.status_sentence}${onOpen ? " Click for details." : ""}`}</title>
    </g>
  );
}

function Person({ x, y, label }: { x: number; y: number; label: string }) {
  const w = label.length * 6.6 + 12;
  return (
    <g transform={`translate(${x}, ${y - 6})`} aria-hidden>
      <rect x="-6" y="-12" width="5" height="12" rx="2" fill="#3E2234" />
      <rect x="1" y="-12" width="5" height="12" rx="2" fill="#3E2234" />
      <path d="M -11 -12 Q -11 -36 0 -36 Q 11 -36 11 -12 Z" fill="#B0124F" />
      <circle cx="0" cy="-44" r="8" fill="#EBC9B4" />
      <g transform={`translate(${-w / 2},-74)`}>
        <rect x="0" y="0" width={w} height="16" rx="8" fill={C.ink} />
        <text x={w / 2} y="11.6" textAnchor="middle" fontSize="10.5" fontWeight="700" fill="#2A0F22">{label}</text>
      </g>
    </g>
  );
}

/** A few pieces of furniture per room, so each one reads as what it is. */
function Furniture({ room, b }: { room: string; b: { x: number; y: number; w: number; h: number } }) {
  const floor = b.y + b.h;
  const desk = (dx: number, key: string, screen = true) => (
    <g key={key}>
      <rect x={b.x + dx} y={floor - 34} width="70" height="7" rx="2" fill={C.desk} />
      <rect x={b.x + dx + 6} y={floor - 27} width="5" height="27" fill={C.desk} />
      <rect x={b.x + dx + 59} y={floor - 27} width="5" height="27" fill={C.desk} />
      {screen && <rect x={b.x + dx + 22} y={floor - 56} width="28" height="20" rx="3" fill={C.screen} />}
      {screen && <rect x={b.x + dx + 25} y={floor - 53} width="22" height="11" rx="2" fill={C.ink} opacity="0.22" />}
    </g>
  );
  const board = (dx: number, cols: number, w = 34) => (
    <g>
      {Array.from({ length: cols }, (_, i) => (
        <g key={i}>
          <rect x={b.x + dx + i * (w + 6)} y={b.y + 72} width={w} height="40" rx="3" fill={C.desk} opacity="0.8" />
          {[0, 1, 2].slice(0, 3 - (i % 3)).map((j) => (
            <rect key={j} x={b.x + dx + i * (w + 6) + 4} y={b.y + 76 + j * 11} width={w - 8} height="8" rx="2" fill={C.ink} opacity="0.28" />
          ))}
        </g>
      ))}
    </g>
  );
  switch (room) {
    case "pipeline":   // the stage board on the back wall
      return <g aria-hidden>{board(b.w - 268, 6)}{desk(30, "d1")}</g>;
    case "planning":
      return <g aria-hidden>{desk(b.w - 250, "d1")}{desk(b.w - 150, "d2")}
        <rect x={b.x + b.w - 330} y={b.y + 64} width="56" height="40" rx="3" fill={C.desk} />
        <path d={`M ${b.x + b.w - 322} ${b.y + 76} h 40 M ${b.x + b.w - 322} ${b.y + 86} h 32 M ${b.x + b.w - 322} ${b.y + 96} h 24`} stroke={C.ink} strokeOpacity="0.35" strokeWidth="3" /></g>;
    case "studio":     // a live screen
      return <g aria-hidden>
        <rect x={b.x + b.w - 200} y={b.y + 60} width="120" height="56" rx="6" fill={C.screen} />
        <circle cx={b.x + b.w - 186} cy={b.y + 74} r="4" fill={GLOW.unavailable} className="nh-blink" />
        <text x={b.x + b.w - 176} y={b.y + 78} fontSize="11" fontWeight="700" fill={C.ink}>LIVE</text>
        <rect x={b.x + b.w - 186} y={b.y + 88} width="92" height="7" rx="3" fill={C.ink} opacity="0.3" />
        <rect x={b.x + b.w - 186} y={b.y + 100} width="64" height="7" rx="3" fill={C.ink} opacity="0.2" />
        {desk(30, "d1")}</g>;
    case "interviews": // a camera on a stand and a screen
      return <g aria-hidden>
        <rect x={b.x + b.w - 120} y={b.y + 62} width="78" height="50" rx="5" fill={C.screen} />
        <circle cx={b.x + b.w - 81} cy={b.y + 84} r="11" fill={C.ink} opacity="0.25" />
        <rect x={b.x + b.w - 92} y={b.y + 96} width="22" height="10" rx="5" fill={C.ink} opacity="0.25" /></g>;
    case "cq":         // a culture compass on the wall
      return <g aria-hidden>
        <circle cx={b.x + b.w - 60} cy={b.y + 84} r="24" fill="none" stroke={C.ink} strokeOpacity="0.35" strokeWidth="3" />
        <path d={`M ${b.x + b.w - 60} ${b.y + 66} l 6 18 l -6 18 l -6 -18 z`} fill={C.ink} opacity="0.4" /></g>;
    case "panel":      // a meeting table
      return <g aria-hidden>
        <rect x={b.x + b.w - 260} y={floor - 30} width="150" height="8" rx="3" fill={C.desk} />
        <rect x={b.x + b.w - 250} y={floor - 22} width="6" height="22" fill={C.desk} />
        <rect x={b.x + b.w - 126} y={floor - 22} width="6" height="22" fill={C.desk} />
        <rect x={b.x + b.w - 230} y={b.y + 62} width="90" height="46" rx="5" fill={C.screen} /></g>;
    case "people":     // a front desk
      return <g aria-hidden>
        <rect x={b.x + 200} y={floor - 40} width="160" height="40" rx="4" fill={C.desk} />
        <rect x={b.x + 200} y={floor - 44} width="160" height="6" rx="3" fill={C.slab} /></g>;
    case "control":    // a wall of screens
      return <g aria-hidden>{[0, 1, 2].map((i) => (
        <rect key={i} x={b.x + b.w - 190 + i * 58} y={b.y + 62} width="50" height="34" rx="3" fill={C.screen} />))}
        {desk(b.w - 170, "d1", false)}</g>;
    case "alex":       // Alex's star
      return <g aria-hidden transform={`translate(${b.x + b.w - 70}, ${b.y + 88})`}>
        <path d="M0 -26 L7 -8 L26 -8 L11 4 L17 23 L0 12 L-17 23 L-11 4 L-26 -8 L-7 -8 Z" fill="#D8467A" className="nh-breathe" /></g>;
    case "marketplace":
      return <g aria-hidden>{[0, 1].map((r) => (
        <g key={r}>
          <rect x={b.x + b.w - 160} y={b.y + 70 + r * 30} width="120" height="5" fill={C.desk} />
          {[0, 1, 2, 3].map((i) => (
            <rect key={i} x={b.x + b.w - 154 + i * 28} y={b.y + 52 + r * 30} width="18" height="18" rx="3" fill={C.ink} opacity={0.18 + 0.08 * i} />))}
        </g>))}</g>;
    default:
      return null;
  }
}

const CSS = `
.nh-sign { font-family: var(--font-display), Lato, system-ui, sans-serif; font-weight: 700; }
.nh-room { cursor: pointer; outline: none; }
.nh-room .nh-outline { stroke: transparent; stroke-width: 4; transition: stroke .15s ease; }
.nh-room:hover .nh-outline { stroke: rgba(247,233,239,.35); }
.nh-room:focus-visible .nh-outline, .nh-room[data-selected] .nh-outline { stroke: #F7E9EF; }
.nh-room .nh-glow { transition: opacity .2s ease; opacity: .85; }
.nh-room:hover .nh-glow, .nh-room:focus-visible .nh-glow { opacity: 1; }
.nh-bot { cursor: pointer; }
.nh-bot:hover { filter: brightness(1.15); }
@keyframes nhWalk { 0% { transform: translateX(-18px); } 100% { transform: translateX(18px); } }
@keyframes nhLegA { 0%,100% { transform: translateY(0); } 50% { transform: translateY(-3px); } }
@keyframes nhLegB { 0%,100% { transform: translateY(-3px); } 50% { transform: translateY(0); } }
@keyframes nhIdle { 0%,100% { transform: translateY(0); } 50% { transform: translateY(-1.5px); } }
@keyframes nhBlink { 0%,86%,100% { opacity: 1; } 90%,96% { opacity: .25; } }
@keyframes nhPulse { 0%,100% { transform: translate(16px,-66px); } 50% { transform: translate(16px,-68px); } }
@keyframes nhBreathe { 0%,100% { opacity: .9; } 50% { opacity: .55; } }
@keyframes nhFlow { to { stroke-dashoffset: -230; } }
.nh-walk { animation: nhWalk 3.2s ease-in-out infinite alternate; }
.nh-leg-a { animation: nhLegA .5s linear infinite; }
.nh-leg-b { animation: nhLegB .5s linear infinite; }
.nh-idle { animation: nhIdle 3.4s ease-in-out infinite; }
.nh-blink { animation: nhBlink 4.5s ease-in-out infinite; }
.nh-pulse { animation: nhPulse 1.8s ease-in-out infinite; }
.nh-breathe { animation: nhBreathe 3.6s ease-in-out infinite; }
.nh-flow { animation: nhFlow 9s linear infinite; }
@media (prefers-reduced-motion: reduce) {
  .nh-walk, .nh-leg-a, .nh-leg-b, .nh-idle, .nh-blink, .nh-pulse, .nh-breathe, .nh-flow { animation: none !important; }
}
`;
