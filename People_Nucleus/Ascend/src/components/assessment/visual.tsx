"use client";

import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import clsx from "clsx";
import {
  AppWindow,
  Banknote,
  BatteryLow,
  Bot,
  BookOpen,
  BrickWall,
  Bug,
  Building2,
  Cable,
  Calendar,
  Camera,
  Car,
  ChartColumn,
  Check,
  CircleQuestionMark,
  Clipboard,
  Clock,
  Cloud,
  Code,
  Coffee,
  Container,
  Cpu,
  CreditCard,
  Database,
  DoorOpen,
  FileText,
  FireExtinguisher,
  Flag,
  Flame,
  Gauge,
  GitBranch,
  Globe,
  HardDrive,
  HardHat,
  Headset,
  IdCard,
  Key,
  Landmark,
  Laptop,
  Layers,
  Lightbulb,
  ListOrdered,
  Lock,
  LockOpen,
  Mail,
  MapPin,
  Megaphone,
  MessageSquare,
  Monitor,
  Network,
  Package,
  Phone,
  Plug,
  Printer,
  RadioTower,
  Receipt,
  Router,
  Scale,
  Server,
  Shield,
  ShoppingCart,
  Smartphone,
  Split,
  Star,
  Store,
  Terminal,
  ThumbsDown,
  ThumbsUp,
  Trash2,
  TrendingDown,
  TrendingUp,
  TriangleAlert,
  Truck,
  User,
  UserCheck,
  UserCog,
  UserRound,
  UserX,
  Users,
  BadgeCheck,
  Wallet,
  Warehouse,
  Factory,
  Webhook,
  Wifi,
  Wrench,
  X,
  Zap,
  type LucideIcon,
} from "lucide-react";
import type { DiagramSpec, SceneSpec } from "@/lib/types";

/* ==================================================================== *
 * Pictures for the visual formats: diagrams and workplace scenes.
 *
 * Both are drawn from structure, never from coordinates the AI has to get
 * right: a diagram is boxes and arrows laid out here for the width
 * available (fewer per row on a phone), and a scene places icons at
 * percentages over a backdrop for its setting. Every box and object can be
 * clicked, can hold a dropped label, and shows right and wrong after
 * answering.
 * ==================================================================== */

export const ICONS: Record<string, LucideIcon> = {
  person: User,
  people: Users,
  agent: Headset,
  manager: UserCog,
  customer: UserRound,
  phone: Phone,
  smartphone: Smartphone,
  sim: CreditCard,
  router: Router,
  wifi: Wifi,
  tower: RadioTower,
  server: Server,
  database: Database,
  cloud: Cloud,
  laptop: Laptop,
  monitor: Monitor,
  printer: Printer,
  shield: Shield,
  lock: Lock,
  unlock: LockOpen,
  key: Key,
  document: FileText,
  receipt: Receipt,
  cash: Banknote,
  wallet: Wallet,
  card: CreditCard,
  cart: ShoppingCart,
  store: Store,
  box: Package,
  truck: Truck,
  warehouse: Warehouse,
  factory: Factory,
  building: Building2,
  bank: Landmark,
  clipboard: Clipboard,
  calendar: Calendar,
  clock: Clock,
  alert: TriangleAlert,
  fire: Flame,
  extinguisher: FireExtinguisher,
  door: DoorOpen,
  camera: Camera,
  mail: Mail,
  chat: MessageSquare,
  megaphone: Megaphone,
  chart: ChartColumn,
  "trend-down": TrendingDown,
  "trend-up": TrendingUp,
  gauge: Gauge,
  battery: BatteryLow,
  plug: Plug,
  cable: Cable,
  power: Zap,
  cpu: Cpu,
  disk: HardDrive,
  network: Network,
  globe: Globe,
  pin: MapPin,
  car: Car,
  tools: Wrench,
  helmet: HardHat,
  trash: Trash2,
  coffee: Coffee,
  "id-card": IdCard,
  badge: BadgeCheck,
  scale: Scale,
  book: BookOpen,
  idea: Lightbulb,
  bot: Bot,
  code: Code,
  terminal: Terminal,
  branch: GitBranch,
  bug: Bug,
  queue: ListOrdered,
  api: Webhook,
  balancer: Split,
  container: Container,
  firewall: BrickWall,
  cache: Layers,
  app: AppWindow,
  "user-check": UserCheck,
  "user-x": UserX,
  star: Star,
  "thumbs-up": ThumbsUp,
  "thumbs-down": ThumbsDown,
  question: CircleQuestionMark,
  check: Check,
  cross: X,
  flag: Flag,
};

export const iconFor = (name?: string): LucideIcon => (name && ICONS[name]) || CircleQuestionMark;

/** Width of an element, tracked as it resizes, so a layout can fit it. */
function useWidth<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const [width, setWidth] = useState(0);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    setWidth(el.clientWidth);
    const ro = new ResizeObserver(([entry]) => setWidth(entry.contentRect.width));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, width] as const;
}

/* ------------------------------ diagrams ------------------------------ */

interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

const BOX_H = 72;

/** The order a flow is read in: from a box nothing points to, along the arrows. */
function flowOrder(d: DiagramSpec): string[] {
  const ids = d.nodes.map((n) => n.id);
  const incoming = new Set(d.edges.map((e) => e.to));
  const start = ids.find((id) => !incoming.has(id)) ?? ids[0];
  const order: string[] = [];
  const visit = (id: string) => {
    if (order.includes(id) || !ids.includes(id)) return;
    order.push(id);
    for (const e of d.edges.filter((x) => x.from === id)) visit(e.to);
  };
  visit(start);
  for (const id of ids) if (!order.includes(id)) order.push(id);
  return order;
}

function layoutDiagram(d: DiagramSpec, width: number): { boxes: Map<string, Box>; height: number; bands: { label: string; y: number }[] } {
  const boxes = new Map<string, Box>();
  const bands: { label: string; y: number }[] = [];
  const W = Math.max(280, width);
  // Labelled arrows need room between boxes for the label to sit on the line.
  const labelled = d.edges.some((e) => e.label);
  const gapX = W < 520 ? (labelled ? 30 : 14) : labelled ? 72 : 28;
  const gapY = labelled ? 56 : 46;

  if (d.kind === "layers") {
    const groups = d.groups?.length ? d.groups : [{ id: "_", label: "" }];
    const perRow = W < 520 ? 2 : W < 800 ? 3 : 4;
    let y = 0;
    for (const g of groups) {
      const members = d.nodes.filter((n) => (groups.length === 1 ? true : n.group === g.id));
      if (!members.length) continue;
      if (g.label) {
        bands.push({ label: g.label, y });
        y += 22;
      }
      for (let r = 0; r < members.length; r += perRow) {
        const row = members.slice(r, r + perRow);
        const w = Math.min(200, (W - gapX * (row.length + 1)) / row.length);
        const total = row.length * w + (row.length - 1) * gapX;
        row.forEach((n, i) => boxes.set(n.id, { x: (W - total) / 2 + i * (w + gapX), y, w, h: BOX_H }));
        y += BOX_H + gapY;
      }
    }
    return { boxes, height: Math.max(0, y - gapY + 8), bands };
  }

  if (d.kind === "cycle" || d.kind === "hub") {
    const ring = d.kind === "hub" ? d.nodes.slice(1) : d.nodes;
    const w = Math.min(150, W < 520 ? 116 : 150);
    const radius = Math.max(110, Math.min(W / 2 - w / 2 - 8, 200));
    const cx = W / 2;
    const cy = radius + BOX_H / 2 + 4;
    ring.forEach((n, i) => {
      const a = -Math.PI / 2 + (2 * Math.PI * i) / ring.length;
      boxes.set(n.id, { x: cx + radius * Math.cos(a) - w / 2, y: cy + radius * Math.sin(a) * 0.82 - BOX_H / 2, w, h: BOX_H });
    });
    if (d.kind === "hub" && d.nodes[0]) boxes.set(d.nodes[0].id, { x: cx - w / 2, y: cy - BOX_H / 2, w, h: BOX_H });
    return { boxes, height: cy + radius * 0.82 + BOX_H / 2 + 8, bands };
  }

  // flow: reading order, wrapped into rows that snake so each arrow stays short.
  const order = flowOrder(d);
  const perRow = Math.min(order.length, W < 520 ? 2 : W < 800 ? 3 : 5);
  const w = Math.min(190, (W - gapX * (perRow + 1)) / perRow);
  const total = perRow * w + (perRow - 1) * gapX;
  order.forEach((id, i) => {
    const row = Math.floor(i / perRow);
    let col = i % perRow;
    if (row % 2 === 1) col = perRow - 1 - col;
    boxes.set(id, { x: (W - total) / 2 + col * (w + gapX), y: row * (BOX_H + gapY), w, h: BOX_H });
  });
  const rows = Math.ceil(order.length / perRow);
  return { boxes, height: rows * (BOX_H + gapY) - gapY + 8, bands };
}

/** Where the line from a box's centre towards a point leaves the box. */
function exitPoint(b: Box, tx: number, ty: number) {
  const cx = b.x + b.w / 2;
  const cy = b.y + b.h / 2;
  const dx = tx - cx;
  const dy = ty - cy;
  if (!dx && !dy) return { x: cx, y: cy };
  const sx = dx ? b.w / 2 / Math.abs(dx) : Infinity;
  const sy = dy ? b.h / 2 / Math.abs(dy) : Infinity;
  const s = Math.min(sx, sy);
  return { x: cx + dx * s, y: cy + dy * s };
}

export type MarkState = "picked" | "right" | "wrong" | "missed" | undefined;

export function DiagramView({
  diagram,
  stateOf,
  onNodeClick,
  slotText,
  slotActive,
  onSlotDrop,
  clickable,
}: {
  diagram: DiagramSpec;
  /** How a box should look: picked, or after answering right / wrong / missed. */
  stateOf?: (id: string) => MarkState;
  onNodeClick?: (id: string) => void;
  /** diagram_label: what has been placed in each blank box. */
  slotText?: (id: string) => string | undefined;
  /** A label is picked up and waiting to be placed. */
  slotActive?: boolean;
  onSlotDrop?: (nodeId: string, chipId: string) => void;
  clickable?: boolean;
}) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const { boxes, height, bands } = layoutDiagram(diagram, width || 640);
  const markerId = `arrow-${diagram.title.replace(/\W+/g, "").slice(0, 12)}-${diagram.nodes.length}`;

  return (
    <figure data-q="panel" className="rounded-2xl bg-surface-2 p-4 shadow-[inset_0_0_0_1px_var(--line)] sm:p-5">
      <figcaption className="mb-3 text-label font-semibold uppercase tracking-[0.07em] text-subtle">{diagram.title}</figcaption>
      <div ref={ref} className="relative w-full" style={{ height }}>
        {width ? (
          <>
            <svg className="pointer-events-none absolute inset-0" width={width} height={height} aria-hidden>
              <defs>
                <marker id={markerId} viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
                  <path d="M0,0 L10,5 L0,10 z" fill="var(--line-heavy)" />
                </marker>
              </defs>
              {diagram.edges.map((e, i) => {
                const a = boxes.get(e.from);
                const b = boxes.get(e.to);
                if (!a || !b) return null;
                const p = exitPoint(a, b.x + b.w / 2, b.y + b.h / 2);
                const q = exitPoint(b, a.x + a.w / 2, a.y + a.h / 2);
                return (
                  <line
                    key={i}
                    x1={p.x}
                    y1={p.y}
                    x2={q.x}
                    y2={q.y}
                    stroke="var(--line-heavy)"
                    strokeWidth={1.6}
                    markerEnd={`url(#${markerId})`}
                  />
                );
              })}
            </svg>
            {bands.map((band) => (
              <p
                key={band.label + band.y}
                className="absolute left-0 text-[11px] font-semibold uppercase tracking-[0.08em] text-subtle"
                style={{ top: band.y }}
              >
                {band.label}
              </p>
            ))}
            {diagram.edges.map((e, i) => {
              const a = boxes.get(e.from);
              const b = boxes.get(e.to);
              if (!e.label || !a || !b) return null;
              return (
                <span
                  key={`l${i}`}
                  className="pointer-events-none absolute -translate-x-1/2 -translate-y-1/2 whitespace-nowrap rounded-pill bg-surface px-2 py-0.5 text-[11px] font-semibold text-muted shadow-[inset_0_0_0_1px_var(--line)]"
                  style={{ left: (a.x + a.w / 2 + b.x + b.w / 2) / 2, top: (a.y + a.h / 2 + b.y + b.h / 2) / 2 }}
                >
                  {e.label}
                </span>
              );
            })}
            {diagram.nodes.map((n) => {
              const box = boxes.get(n.id);
              if (!box) return null;
              const Icon = iconFor(n.icon);
              const state = stateOf?.(n.id);
              const placed = n.hidden ? slotText?.(n.id) : undefined;
              const isSlot = Boolean(n.hidden);
              const interactive = Boolean((clickable && !isSlot) || (isSlot && onSlotDrop));
              return (
                <button
                  key={n.id}
                  type="button"
                  data-q="card"
                  disabled={!interactive}
                  aria-pressed={state === "picked"}
                  aria-label={isSlot ? placed ?? "Empty box — place a label here" : n.label}
                  onClick={() => onNodeClick?.(n.id)}
                  onDragOver={(e) => isSlot && onSlotDrop && e.preventDefault()}
                  onDrop={(e) => {
                    const chip = e.dataTransfer.getData("text/plain");
                    if (chip && isSlot) onSlotDrop?.(n.id, chip);
                  }}
                  className={clsx(
                    "q-press absolute flex flex-col items-center justify-center gap-1 rounded-xl px-2 text-center transition-[box-shadow,background-color] disabled:cursor-default",
                    state === "right"
                      ? "bg-success-soft shadow-[inset_0_0_0_2px_var(--success)]"
                      : state === "wrong"
                        ? "bg-danger-soft shadow-[inset_0_0_0_2px_var(--danger)]"
                        : state === "missed"
                          ? "bg-surface shadow-[inset_0_0_0_2px_var(--success)] outline-dashed outline-1 outline-offset-2 outline-[var(--success)]"
                          : state === "picked"
                            ? "bg-brand-soft shadow-[inset_0_0_0_2px_var(--brand)]"
                            : isSlot
                              ? clsx(
                                  "outline-dashed outline-[1.5px] -outline-offset-2",
                                  placed ? "bg-brand-soft outline-[var(--brand)]" : slotActive ? "bg-brand-soft/60 outline-[var(--brand)]" : "bg-surface outline-[var(--line-heavy)]",
                                )
                              : "bg-surface shadow-[inset_0_0_0_1px_var(--line-strong)]",
                    interactive && !state && "cursor-pointer hover:shadow-[inset_0_0_0_1.5px_var(--brand)]",
                  )}
                  style={{ left: box.x, top: box.y, width: box.w, height: box.h }}
                >
                  {isSlot && !placed ? (
                    <span className="text-label text-subtle">{slotActive ? "Place here" : "?"}</span>
                  ) : (
                    <>
                      <Icon size={18} className={clsx("shrink-0", state === "right" ? "text-success" : state === "wrong" ? "text-danger" : "text-brand")} aria-hidden />
                      <span className="line-clamp-2 text-[12.5px] font-semibold leading-tight">{placed ?? n.label}</span>
                    </>
                  )}
                </button>
              );
            })}
          </>
        ) : null}
      </div>
    </figure>
  );
}

/* ------------------------------ scenes ------------------------------ */

/** A light backdrop per setting — enough to say where we are, never enough to distract. */
function Backdrop({ kind }: { kind: string }) {
  const floor = "var(--sunken)";
  const line = "var(--line-strong)";
  const shapes: Record<string, ReactNode> = {
    store: (
      <>
        <rect x="8" y="58" width="84" height="8" rx="1.5" fill={line} opacity="0.5" />
        <rect x="10" y="14" width="22" height="14" rx="1" fill="none" stroke={line} strokeWidth="0.5" />
        <rect x="68" y="14" width="22" height="14" rx="1" fill="none" stroke={line} strokeWidth="0.5" />
      </>
    ),
    office: (
      <>
        {[12, 34, 56, 78].map((x) => (
          <rect key={x} x={x} y="10" width="12" height="18" rx="1" fill="none" stroke={line} strokeWidth="0.5" />
        ))}
        <rect x="20" y="62" width="60" height="5" rx="1" fill={line} opacity="0.4" />
      </>
    ),
    callcenter: (
      <>
        {[22, 42, 62].map((y) => (
          <rect key={y} x="8" y={y + 16} width="84" height="3" rx="1" fill={line} opacity="0.4" />
        ))}
      </>
    ),
    "tower-site": (
      <>
        <rect x="0" y="64" width="100" height="36" fill={floor} />
        <path d="M50 10 L44 64 M50 10 L56 64 M46 40 L54 40 M45 52 L55 52" stroke={line} strokeWidth="0.6" fill="none" />
      </>
    ),
    datacenter: (
      <>
        {[10, 28, 46, 64, 82].map((x) => (
          <rect key={x} x={x} y="12" width="9" height="50" rx="1" fill="none" stroke={line} strokeWidth="0.5" />
        ))}
      </>
    ),
    warehouse: (
      <>
        {[18, 36, 54].map((y) => (
          <rect key={y} x="6" y={y} width="88" height="2" fill={line} opacity="0.45" />
        ))}
      </>
    ),
    street: <rect x="0" y="70" width="100" height="14" fill={line} opacity="0.35" />,
    meeting: <ellipse cx="50" cy="55" rx="30" ry="12" fill="none" stroke={line} strokeWidth="0.6" />,
    factory: <path d="M6 64 L6 40 L22 48 L22 40 L38 48 L38 40 L54 48 L54 64 Z" fill="none" stroke={line} strokeWidth="0.6" />,
    branch: <rect x="10" y="56" width="80" height="7" rx="1.5" fill={line} opacity="0.5" />,
    network: (
      <g stroke={line} strokeWidth="0.3" opacity="0.6">
        {[20, 40, 60, 80].map((v) => (
          <g key={v}>
            <line x1={v} y1="0" x2={v} y2="100" />
            <line x1="0" y1={v} x2="100" y2={v} />
          </g>
        ))}
      </g>
    ),
    home: <rect x="18" y="56" width="40" height="10" rx="3" fill={line} opacity="0.45" />,
  };
  return (
    <svg className="absolute inset-0 h-full w-full" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden>
      <rect x="0" y="66" width="100" height="34" fill={floor} opacity="0.7" />
      {shapes[kind] ?? shapes.office}
    </svg>
  );
}

export function SceneView({
  scene,
  stateOf,
  onPick,
  locked,
}: {
  scene: SceneSpec;
  stateOf?: (id: string) => MarkState;
  onPick?: (id: string) => void;
  locked?: boolean;
}) {
  return (
    <figure data-q="panel" className="overflow-hidden rounded-2xl bg-surface-2 shadow-[inset_0_0_0_1px_var(--line)]">
      <figcaption className="flex items-center justify-between gap-3 border-b border-line px-4 py-2.5">
        <span className="text-label font-semibold uppercase tracking-[0.07em] text-subtle">{scene.title}</span>
        {!locked ? <span className="text-label text-subtle">Tap what you see</span> : null}
      </figcaption>
      <div className="relative aspect-[3/4] w-full bg-gradient-to-b from-[var(--surface)] to-[var(--surface-2)] sm:aspect-[16/10]">
        <Backdrop kind={scene.backdrop} />
        {scene.elements.map((el) => {
          const Icon = iconFor(el.icon);
          const state = stateOf?.(el.id);
          return (
            <button
              key={el.id}
              type="button"
              data-q="actor"
              disabled={locked}
              aria-pressed={state === "picked"}
              aria-label={el.note ? `${el.label}: ${el.note}` : el.label}
              onClick={() => onPick?.(el.id)}
              className="group absolute flex w-[96px] -translate-x-1/2 -translate-y-1/2 flex-col items-center gap-1 text-center disabled:cursor-default sm:w-[124px]"
              style={{ left: `${el.x}%`, top: `${el.y}%` }}
            >
              <span
                className={clsx(
                  "q-press grid h-11 w-11 place-items-center rounded-full transition-[box-shadow,background-color] sm:h-12 sm:w-12",
                  state === "right"
                    ? "bg-success text-white shadow-[0_0_0_4px_var(--success-soft)]"
                    : state === "wrong"
                      ? "bg-danger text-white shadow-[0_0_0_4px_var(--danger-soft)]"
                      : state === "missed"
                        ? "bg-surface text-success shadow-[0_0_0_3px_var(--success)]"
                        : state === "picked"
                          ? "bg-brand text-onbrand shadow-[0_0_0_4px_var(--brand-soft)]"
                          : "bg-surface text-fg shadow-md ring-1 ring-[var(--line-strong)] group-hover:ring-[var(--brand)]",
                )}
              >
                <Icon size={20} aria-hidden />
              </span>
              <span className="rounded-md bg-surface/90 px-1.5 py-0.5 text-[11.5px] font-semibold leading-tight shadow-sm sm:text-label">{el.label}</span>
              {el.note ? (
                <span className="rounded-md bg-gold-soft px-1.5 py-0.5 text-[10.5px] leading-tight text-fg sm:text-[11.5px]">{el.note}</span>
              ) : null}
            </button>
          );
        })}
      </div>
    </figure>
  );
}
