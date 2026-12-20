"use client";

import {
  ChevronDown,
  ChevronsDownUp,
  ChevronsUpDown,
  ExternalLink,
  LayoutGrid,
  ListTree,
  Maximize,
  Minus,
  Plus,
  Search,
  Target,
  Users,
  X,
} from "lucide-react";
import Link from "next/link";
import {
  type ReactNode,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useTransition,
} from "react";

import { JwDisc } from "@/components/brand/brand";
import { VenetianLoader } from "@/components/loaders/venetian-loader";
import { ProgressRing } from "@/components/visuals/progress-ring";
import { elbowPath, layoutTree, pathToRoot } from "@/lib/graph-layout";
import {
  attentionBelow,
  type Graph,
  type GraphNode,
  type Tone,
} from "@/lib/organisation";
import { initials } from "@/lib/people";
import { cn } from "@/lib/utils";
import type { NodeType } from "@/lib/views";

const SIZE = {
  goals: { w: 256, h: 128, gapY: 84 },
  people: { w: 244, h: 116, gapY: 60 },
} as const;
const GAP_X = 22;
const PAD = 48;
const ZOOM_MIN = 0.35;
const ZOOM_MAX = 1.4;

const TONE_RAIL: Record<Tone, string> = {
  success: "bg-success",
  warning: "bg-warning",
  info: "bg-info",
  muted: "bg-border-strong",
  brand: "bg-primary",
};

const TONE_TEXT: Record<Tone, string> = {
  success: "text-success bg-success-tint",
  warning: "text-warning bg-warning-tint",
  info: "text-info bg-info-tint",
  muted: "text-ink-2 bg-muted",
  brand: "text-brand-strong bg-brand-tint",
};

const TONE_DOT: Record<Tone, string> = {
  success: "bg-success",
  warning: "bg-warning",
  info: "bg-info",
  muted: "bg-border-strong",
  brand: "bg-primary",
};

const KIND_ICON = {
  scorecard: LayoutGrid,
  scorecard_line: ListTree,
  team_kpi: Users,
  kpi: Target,
} as const;

type Loader = (type: NodeType, id: string) => Promise<GraphNode[] | null>;
type Point = { x: number; y: number };

function reduceMotion(): boolean {
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

const toolButton =
  "bg-surface-2/60 border-transparent text-ink-2 hover:bg-surface-2 hover:text-foreground focus-visible:ring-ring/50 inline-flex h-11 shrink-0 items-center gap-1.5 rounded-lg border px-3 text-xs font-semibold outline-none focus-visible:ring-3 md:h-9";

/**
 * The organisation graph (A-78), on the whole page as in the prototype: the
 * tree centred on a dotted canvas, a floating toolbar over it, details
 * sliding in from the right. Nodes open one level per click; hovering lights
 * the line of sight. Everything shown came from the API for this person;
 * the graph never decides access. Motion answers the person: the first
 * reveal cascades level by level, an opened branch unfurls from its parent,
 * moved cards glide, the view follows what was opened. Reduced motion
 * keeps only a short fade for new cards.
 */
export function OrgGraph({
  graph,
  kind,
  focusId,
  loadChildren,
  ariaLabel,
  panel,
  selectFocus = true,
  toolbar,
  actions,
  legend,
}: {
  graph: Graph;
  kind: "goals" | "people";
  focusId?: string;
  /** Open the focused node's details at once (the goals view's `?focus=`);
      otherwise the graph only centres on it. */
  selectFocus?: boolean;
  loadChildren?: Loader;
  ariaLabel: string;
  /** A wider view for some nodes in place of the details (the people view's
      alignment); null keeps the details. */
  panel?: (node: GraphNode, close: () => void) => ReactNode;
  /** The page's title and switches, at the left of the toolbar. */
  toolbar?: ReactNode;
  /** Links at the right of the toolbar. */
  actions?: ReactNode;
  legend?: { tone: Tone; text: string }[];
}) {
  const NODE_W = SIZE[kind].w;
  const NODE_H = SIZE[kind].h;
  const [nodes, setNodes] = useState(graph.nodes);
  const [children, setChildren] = useState(graph.children);
  const [open, setOpen] = useState(() => new Set(graph.open));
  const [selected, setSelected] = useState<string | null>(
    selectFocus ? (focusId ?? null) : null,
  );
  const [hovered, setHovered] = useState<string | null>(null);
  const [loading, setLoading] = useState<string | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [zoom, setZoom] = useState(1);
  // A camera move asked for and not yet made (it waits for a new zoom).
  const [cameraTick, setCameraTick] = useState(0);
  const [query, setQuery] = useState("");
  // The canvas's size and how far the floating toolbar reaches down.
  const [view, setView] = useState<{ w: number; h: number; bar: number }>({
    w: 0,
    h: 0,
    bar: 72,
  });
  const ready = view.w > 0;
  const [, startTransition] = useTransition();

  const canvasRef = useRef<HTMLDivElement>(null);
  const barRef = useRef<HTMLDivElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const cameraRef = useRef<HTMLDivElement>(null);
  const camera = useRef<{
    id: string;
    how: "centre" | "below";
    left: number;
    top: number;
    zoom: number;
  } | null>(null);
  const shownBefore = useRef<Map<string, Point>>(new Map());
  const firstReveal = useRef(true);
  const scrolledTo = useRef(false);
  const follow = useRef<string | null>(null);
  const pan = useRef<{
    x: number;
    y: number;
    left: number;
    top: number;
  } | null>(null);

  useLayoutEffect(() => {
    const canvas = canvasRef.current;
    const bar = barRef.current;
    if (!canvas) return;
    let first = true;
    const measure = () => {
      const next = {
        w: canvas.clientWidth,
        h: canvas.clientHeight,
        bar: bar ? bar.offsetTop + bar.offsetHeight : 72,
      };
      setView(next);
      if (!first) return;
      first = false;
      // Opening: the whole tree in view, if it fits at a readable size.
      const start = firstLayout.current;
      const whole = Math.min(
        1,
        (next.w - 32) / (start.width + PAD * 2),
        (next.h - next.bar - 56) / (start.height + PAD * 2),
      );
      const floor = next.w < 640 ? 0.6 : 0.72;
      if (whole < 1) setZoom(Number(Math.max(floor, whole).toFixed(2)));
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(canvas);
    if (bar) observer.observe(bar);
    return () => observer.disconnect();
  }, []);

  const layout = useMemo(
    () =>
      layoutTree({
        roots: graph.roots,
        open,
        childrenOf: (id) => children[id],
        nodeWidth: NODE_W,
        nodeHeight: NODE_H,
        gapX: GAP_X,
        gapY: SIZE[kind].gapY,
      }),
    [graph.roots, open, children, NODE_W, NODE_H, kind],
  );

  // The stage is at least the canvas's size, with the tree centred across it
  // and clear of the toolbar; on a wider tree it scrolls.
  const top = (view.bar + 40) / zoom;
  const stageW = Math.max(layout.width + PAD * 2, view.w / zoom);
  const stageH = Math.max(layout.height + top + PAD * 3, view.h / zoom);
  const offsetX = (stageW - layout.width) / 2;

  const firstLayout = useRef(layout);

  const at = useMemo(
    () =>
      new Map(
        layout.nodes.map((placed) => [
          placed.id,
          { ...placed, x: placed.x + offsetX, y: placed.y + top },
        ]),
      ),
    [layout, offsetX, top],
  );

  // Parent of every loaded node, open or not (for search and focus).
  const parentOfAll = useMemo(() => {
    const map = new Map<string, string>();
    for (const [parent, kids] of Object.entries(children)) {
      for (const kid of kids) map.set(kid, parent);
    }
    return map;
  }, [children]);

  const lit = useMemo(() => {
    const target = hovered ?? selected;
    return target && at.has(target)
      ? new Set(pathToRoot(target, layout.parentOf))
      : new Set<string>();
  }, [hovered, selected, at, layout.parentOf]);

  // New cards and connectors arrive with motion; existing ones glide (CSS).
  useLayoutEffect(() => {
    if (!ready) return;
    const stage = stageRef.current;
    const before = shownBefore.current;
    const fresh = layout.nodes.filter((placed) => !before.has(placed.id));
    const first = firstReveal.current;
    firstReveal.current = false;
    shownBefore.current = new Map(
      [...at].map(([id, placed]) => [id, { x: placed.x, y: placed.y }]),
    );
    if (!stage || fresh.length === 0) return;
    if (reduceMotion()) {
      // Reduced motion: no travel, no drawing; new cards only fade in, so
      // an opened branch does not appear from nowhere.
      for (const placed of fresh) {
        stage
          .querySelector<HTMLElement>(`[data-card="${CSS.escape(placed.id)}"]`)
          ?.animate([{ opacity: 0 }, { opacity: 1 }], {
            duration: 160,
            easing: "cubic-bezier(0.23, 1, 0.32, 1)",
            fill: "backwards",
          });
      }
      return;
    }

    const freshIds = new Set(fresh.map((placed) => placed.id));
    const links = [
      ...stage.querySelectorAll<SVGPathElement>("path[data-to]"),
    ].filter((path) => freshIds.has(path.dataset.to ?? ""));
    // Web Animations: nothing is left on the elements afterwards, and a
    // card React re-renders mid-flight keeps animating.
    for (const link of links) {
      // Each connector draws itself just before the card it leads to.
      const depth = at.get(link.dataset.to ?? "")?.depth ?? 1;
      link.setAttribute("pathLength", "1");
      link.style.strokeDasharray = "1";
      const drawing = link.animate(
        [{ strokeDashoffset: 1 }, { strokeDashoffset: 0 }],
        {
          duration: first ? 560 : 400,
          delay: first ? Math.max(0, depth * 150 - 60) : 0,
          easing: "cubic-bezier(0.33, 1, 0.68, 1)",
          fill: "backwards",
        },
      );
      const tidy = () => {
        link.removeAttribute("pathLength");
        link.style.strokeDasharray = "";
      };
      drawing.onfinish = tidy;
      drawing.oncancel = tidy;
    }
    for (const placed of fresh) {
      const el = stage.querySelector<HTMLElement>(
        `[data-card="${CSS.escape(placed.id)}"]`,
      );
      const now = at.get(placed.id);
      if (!el || !now) continue;
      const parent = layout.parentOf.get(placed.id);
      const origin = parent ? (before.get(parent) ?? at.get(parent)) : null;
      const fromX = !first && origin ? origin.x - now.x : 0;
      const fromY = !first && origin ? origin.y - now.y : 14;
      el.animate(
        [
          {
            transform: `translate(${fromX}px, ${fromY}px) scale(${first ? 0.94 : 0.88})`,
            opacity: 0,
          },
          { transform: "none", opacity: 1 },
        ],
        {
          duration: first ? 520 : 440,
          delay: first ? placed.depth * 150 + 80 : 40,
          easing: "cubic-bezier(0.23, 1, 0.32, 1)",
          fill: "backwards",
        },
      );
    }
  }, [layout, at, ready]);

  /**
   * The camera (A-102): bring a card into view, `closer` to at least full
   * size when the person picked it. The view is moved at once and the canvas
   * then glides from where it was (one composited transform, 500 ms), so a
   * pan and a zoom read as one move. Under reduced motion it simply arrives.
   */
  const centreOn = useCallback(
    (id: string, how: "centre" | "below" = "centre", closer = false) => {
      const canvas = canvasRef.current;
      if (!canvas || !at.has(id)) return;
      camera.current = {
        id,
        how,
        left: canvas.scrollLeft,
        top: canvas.scrollTop,
        zoom,
      };
      const next = closer ? Math.min(ZOOM_MAX, Math.max(zoom, 1)) : zoom;
      if (next !== zoom) setZoom(next);
      else setCameraTick((tick) => tick + 1);
    },
    [at, zoom],
  );

  useLayoutEffect(() => {
    const shot = camera.current;
    const canvas = canvasRef.current;
    if (!shot || !canvas) return;
    camera.current = null;
    const target = at.get(shot.id);
    if (!target) return;
    canvas.scrollLeft = Math.max(
      0,
      (target.x + NODE_W / 2) * zoom - canvas.clientWidth / 2,
    );
    canvas.scrollTop = Math.max(
      0,
      shot.how === "below"
        ? Math.max(shot.top, target.y * zoom - (view.bar + 24))
        : (target.y + NODE_H / 2) * zoom - canvas.clientHeight / 2,
    );
    const sizer = cameraRef.current;
    if (!sizer || reduceMotion()) return;
    // Where the content was, expressed on the new view: the scroll moved by
    // (dx, dy) and the scale by k, so start there and settle to nothing.
    const dx = canvas.scrollLeft - shot.left;
    const dy = canvas.scrollTop - shot.top;
    const k = shot.zoom / zoom;
    if (Math.abs(dx) < 1 && Math.abs(dy) < 1 && Math.abs(k - 1) < 0.001) {
      return;
    }
    // A pick while the last glide is still moving starts from where the
    // canvas is on screen now, not from where that glide was going.
    const live = sizer.getAnimations();
    const now = getComputedStyle(sizer).transform;
    const was = live.length && now !== "none" ? new DOMMatrix(now) : null;
    live.forEach((glide) => glide.cancel());
    const s = was ? was.a : 1;
    const from = `translate(${s * dx + (was?.e ?? 0)}px, ${s * dy + (was?.f ?? 0)}px) scale(${s * k})`;
    sizer.animate([{ transform: from }, { transform: "none" }], {
      duration: 500,
      easing: "cubic-bezier(0.77, 0, 0.175, 1)",
    });
  }, [cameraTick, zoom, at, view.bar, NODE_W, NODE_H]);

  // Land on the focused node, or the viewer, or the top; once.
  useLayoutEffect(() => {
    if (!ready || scrolledTo.current) return;
    const canvas = canvasRef.current;
    const meId = Object.values(nodes).find((node) => node.me)?.id;
    const id = focusId ?? meId ?? graph.roots[0];
    const target = at.get(id);
    if (!canvas || !target) return;
    scrolledTo.current = true;
    canvas.scrollLeft = Math.max(
      0,
      (target.x + NODE_W / 2) * zoom - canvas.clientWidth / 2,
    );
    canvas.scrollTop =
      target.depth === 0
        ? 0
        : Math.max(
            0,
            (target.y + NODE_H / 2) * zoom - canvas.clientHeight * 0.45,
          );
  }, [ready, at, focusId, graph.roots, nodes, zoom, NODE_W, NODE_H]);

  // After a branch opens, the view follows it.
  useEffect(() => {
    const id = follow.current;
    if (!id || !open.has(id)) return;
    follow.current = null;
    requestAnimationFrame(() => centreOn(id, "below"));
  }, [open, centreOn]);

  function toggle(id: string) {
    setFailed(null);
    if (open.has(id)) {
      setOpen((current) => {
        const next = new Set(current);
        next.delete(id);
        return next;
      });
      return;
    }
    follow.current = id;
    const node = nodes[id];
    if (children[id] === undefined && node.ref && loadChildren) {
      setLoading(id);
      startTransition(async () => {
        const found = await loadChildren(node.ref!.type, node.ref!.id);
        setLoading(null);
        if (!found) {
          follow.current = null;
          setFailed(id);
          return;
        }
        setNodes((current) => {
          const next = { ...current };
          for (const kid of found) next[kid.id] = kid;
          return next;
        });
        setChildren((current) => ({
          ...current,
          [id]: found.map((kid) => kid.id),
        }));
        setOpen((current) => new Set(current).add(id));
      });
      return;
    }
    setOpen((current) => new Set(current).add(id));
  }

  function expandLoaded() {
    setOpen(new Set(Object.keys(children)));
  }

  function collapseAll() {
    setOpen(new Set(graph.roots));
    setSelected(null);
    canvasRef.current?.scrollTo({ left: 0, top: 0 });
  }

  function reveal(id: string) {
    setOpen((current) => {
      const next = new Set(current);
      let parent = parentOfAll.get(id);
      while (parent) {
        next.add(parent);
        parent = parentOfAll.get(parent);
      }
      return next;
    });
    setSelected(id);
    setQuery("");
    requestAnimationFrame(() =>
      requestAnimationFrame(() => centreOn(id, "centre", true)),
    );
  }

  function zoomTo(value: number) {
    setZoom(Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, Number(value.toFixed(2)))));
  }

  function fit() {
    const canvas = canvasRef.current;
    if (!canvas) return;
    zoomTo(
      Math.min(
        1,
        (canvas.clientWidth - 32) / (layout.width + PAD * 2),
        (canvas.clientHeight - view.bar - 48) / (layout.height + PAD * 2),
      ),
    );
    canvas.scrollTo({ left: 0, top: 0 });
  }

  // Ctrl + wheel zooms, like a design canvas.
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    function onWheel(event: WheelEvent) {
      if (!event.ctrlKey && !event.metaKey) return;
      event.preventDefault();
      setZoom((value) =>
        Math.min(
          ZOOM_MAX,
          Math.max(
            ZOOM_MIN,
            Number((value - event.deltaY * 0.0015).toFixed(2)),
          ),
        ),
      );
    }
    canvas.addEventListener("wheel", onWheel, { passive: false });
    return () => canvas.removeEventListener("wheel", onWheel);
  }, []);

  const matches = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (q.length < 2) return [];
    return Object.values(nodes)
      .filter((node) => node.title.toLowerCase().includes(q))
      .slice(0, 8);
  }, [nodes, query]);

  const chosen = selected ? nodes[selected] : null;
  const closeSelected = useCallback(() => setSelected(null), []);
  const custom = chosen && panel ? panel(chosen, closeSelected) : null;
  const rootAt = at.get(graph.roots[0]);

  return (
    <div className="relative h-full w-full overflow-hidden">
      <div
        ref={canvasRef}
        className="graph-canvas absolute inset-0 cursor-grab overflow-auto overscroll-contain data-[panning=true]:cursor-grabbing"
        onPointerDown={(event) => {
          if (event.pointerType !== "mouse" || event.button !== 0) return;
          if ((event.target as HTMLElement).closest("button, a, input")) return;
          const canvas = canvasRef.current!;
          pan.current = {
            x: event.clientX,
            y: event.clientY,
            left: canvas.scrollLeft,
            top: canvas.scrollTop,
          };
          canvas.dataset.panning = "true";
          canvas.setPointerCapture(event.pointerId);
        }}
        onPointerMove={(event) => {
          const start = pan.current;
          if (!start) return;
          const canvas = canvasRef.current!;
          canvas.scrollLeft = start.left - (event.clientX - start.x);
          canvas.scrollTop = start.top - (event.clientY - start.y);
        }}
        onPointerUp={() => {
          pan.current = null;
          if (canvasRef.current) canvasRef.current.dataset.panning = "false";
        }}
      >
        <div
          ref={cameraRef}
          className="relative origin-top-left"
          style={{ width: stageW * zoom, height: stageH * zoom }}
        >
          <div
            ref={stageRef}
            role="group"
            aria-label={ariaLabel}
            // A card hovered or picked: its line to the top stays lit and the
            // rest steps back.
            data-focus={lit.size > 0 ? "true" : "false"}
            data-ready={ready ? "true" : "false"}
            className="graph-stage absolute top-0 left-0 origin-top-left"
            style={{
              width: stageW,
              height: stageH,
              transform: `scale(${zoom})`,
            }}
          >
            {rootAt ? (
              <div
                aria-hidden
                className="graph-glow pointer-events-none absolute"
                style={{
                  width: 900,
                  height: 560,
                  transform: `translate(${rootAt.x + NODE_W / 2 - 450}px, ${rootAt.y - 240}px)`,
                }}
              />
            ) : null}
            <svg
              aria-hidden
              width={stageW}
              height={stageH}
              className="pointer-events-none absolute top-0 left-0 overflow-visible"
            >
              {(ready ? layout.links : []).map(([from, to]) => {
                const a = at.get(from)!;
                const b = at.get(to)!;
                const d = elbowPath(
                  a.x + NODE_W / 2,
                  a.y + NODE_H,
                  b.x + NODE_W / 2,
                  b.y,
                );
                const hot = lit.has(from) && lit.has(to);
                return (
                  <g key={`${from}>${to}`}>
                    <path
                      data-to={to}
                      d={d}
                      className={cn("graph-link", hot && "graph-link-hot")}
                    />
                    {/* Light flows only while the pointer is on the line. */}
                    {hot && hovered ? (
                      <path d={d} className="graph-flow" />
                    ) : null}
                  </g>
                );
              })}
            </svg>

            {/* Drawn once the canvas is measured, so nothing jumps to the centre. */}
            {(ready ? layout.nodes : []).map((placed) => {
              const node = nodes[placed.id];
              const spot = at.get(placed.id);
              if (!node || !spot) return null;
              const isOpen = open.has(node.id);
              const below = children[node.id]?.length ?? node.below;
              const attention =
                !isOpen && below > 0
                  ? attentionBelow({ nodes, children }, node.id)
                  : 0;
              return (
                <div
                  key={node.id}
                  className="graph-node absolute top-0 left-0"
                  style={{
                    width: NODE_W,
                    height: NODE_H,
                    transform: `translate(${spot.x}px, ${spot.y}px)`,
                  }}
                  data-lit={lit.has(node.id) ? "true" : "false"}
                  onPointerEnter={() => setHovered(node.id)}
                  onPointerLeave={() =>
                    setHovered((current) =>
                      current === node.id ? null : current,
                    )
                  }
                >
                  <div data-card={node.id} className="h-full w-full">
                    <NodeCard
                      node={node}
                      selected={selected === node.id}
                      onSelect={() => {
                        const picking = selected !== node.id;
                        setSelected(picking ? node.id : null);
                        if (picking) centreOn(node.id, "centre", true);
                      }}
                      onKey={(key) => {
                        if ((key === "+" || key === "=") && !isOpen && below)
                          toggle(node.id);
                        if (key === "-" && isOpen) toggle(node.id);
                      }}
                    />
                    {below > 0 ? (
                      <button
                        type="button"
                        onClick={() => toggle(node.id)}
                        aria-expanded={isOpen}
                        aria-label={`${isOpen ? "Collapse" : "Open"} ${node.title}${attention ? `, ${attention} overdue below` : ""}`}
                        className={cn(
                          "focus-visible:ring-ring/50 absolute -bottom-3.5 left-1/2 z-[2] flex h-7 min-w-7 -translate-x-1/2 items-center justify-center gap-0.5 rounded-full border px-2 text-xs font-bold tabular-nums shadow-[0_4px_12px_-4px_var(--shadow-c2)] transition-[background-color,border-color,color,transform] duration-150 ease-out outline-none before:absolute before:-inset-2.5 before:content-[''] hover:scale-110 focus-visible:ring-3 active:scale-95",
                          attention
                            ? "border-warning bg-warning-tint text-warning graph-ping"
                            : isOpen
                              ? "border-border-strong bg-card text-ink-2"
                              : "border-primary/60 bg-card text-brand-strong hover:bg-brand-tint",
                        )}
                      >
                        {loading === node.id ? (
                          <VenetianLoader label={`Opening ${node.title}`} />
                        ) : isOpen ? (
                          <Minus aria-hidden className="size-3" />
                        ) : (
                          <>
                            {below}
                            <ChevronDown aria-hidden className="size-3" />
                          </>
                        )}
                      </button>
                    ) : null}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </div>

      {/* Edges fade into the page, so the canvas has no hard frame. */}
      <div
        aria-hidden
        className="graph-vignette pointer-events-none absolute inset-0"
      />

      <div
        ref={barRef}
        className="glass-strong absolute top-3 right-3 left-3 z-30 flex flex-wrap items-center gap-2 rounded-2xl border px-3 py-2 md:top-4 md:right-4 md:left-4"
      >
        {toolbar}
        {/* Phones: search, fit and the list link on a row of their own. */}
        <span aria-hidden className="h-0 basis-full sm:hidden" />
        <span aria-hidden className="bg-border mx-1 hidden h-6 w-px lg:block" />
        <div className="relative min-w-0 flex-1 sm:flex-none">
          <label className="sr-only" htmlFor="graph-search">
            Find in the graph
          </label>
          <Search
            aria-hidden
            className="text-ink-3 pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2"
          />
          <input
            id="graph-search"
            type="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Find in the graph"
            autoComplete="off"
            dir="auto"
            className="border-input bg-surface-2/60 focus-visible:border-ring focus-visible:ring-ring/50 h-11 w-full rounded-lg border pr-3 pl-9 text-base outline-none focus-visible:ring-3 sm:w-40 md:h-9 md:text-sm xl:w-52"
          />
          {matches.length > 0 ? (
            <ul className="bg-popover border-border shadow-float absolute top-full left-0 z-40 mt-1.5 w-72 overflow-hidden rounded-2xl border p-1">
              {matches.map((node) => (
                <li key={node.id}>
                  <button
                    type="button"
                    onClick={() => reveal(node.id)}
                    className="hover:bg-surface-2 focus-visible:bg-surface-2 flex min-h-11 w-full flex-col items-start rounded-lg px-3 py-1.5 text-left outline-none"
                  >
                    <span className="truncate text-sm font-semibold" dir="auto">
                      {node.title}
                    </span>
                    <span className="text-ink-3 text-xs">{node.label}</span>
                  </button>
                </li>
              ))}
            </ul>
          ) : null}
        </div>
        <button
          type="button"
          onClick={expandLoaded}
          aria-label="Open all loaded"
          title="Open all loaded"
          className={cn(
            toolButton,
            "hidden w-9 justify-center px-0 md:inline-flex",
          )}
        >
          <ChevronsUpDown aria-hidden className="size-4" />
        </button>
        <button
          type="button"
          onClick={collapseAll}
          aria-label="Collapse"
          title="Collapse"
          className={cn(
            toolButton,
            "hidden w-9 justify-center px-0 md:inline-flex",
          )}
        >
          <ChevronsDownUp aria-hidden className="size-4" />
        </button>
        <span className="hidden flex-1 md:block" />
        <div
          role="group"
          aria-label="Zoom"
          className="bg-surface-2/60 flex items-center overflow-hidden rounded-lg border border-transparent"
        >
          <button
            type="button"
            aria-label="Zoom out"
            onClick={() => zoomTo(zoom - 0.15)}
            className="text-ink-2 hover:bg-surface-2 focus-visible:bg-surface-2 flex size-11 items-center justify-center outline-none md:size-9"
          >
            <Minus aria-hidden className="size-4" />
          </button>
          <span
            aria-live="polite"
            className="text-ink-2 hidden w-12 text-center text-xs font-semibold tabular-nums md:block"
          >
            {Math.round(zoom * 100)}%
          </span>
          <button
            type="button"
            aria-label="Zoom in"
            onClick={() => zoomTo(zoom + 0.15)}
            className="text-ink-2 hover:bg-surface-2 focus-visible:bg-surface-2 flex size-11 items-center justify-center outline-none md:size-9"
          >
            <Plus aria-hidden className="size-4" />
          </button>
          <button
            type="button"
            aria-label="Fit to view"
            onClick={fit}
            className="text-ink-2 hover:bg-surface-2 focus-visible:bg-surface-2 border-border flex size-11 items-center justify-center outline-none md:size-9 md:border-l"
          >
            <Maximize aria-hidden className="size-4" />
          </button>
        </div>
        {actions}
      </div>

      <div className="pointer-events-none absolute right-4 bottom-4 left-4 z-10 hidden items-end justify-between gap-4 md:flex">
        {legend && legend.length > 0 ? (
          <ul
            aria-label="Key"
            className="glass pointer-events-auto flex flex-wrap items-center gap-x-4 gap-y-1 rounded-2xl border px-3.5 py-2 text-xs font-semibold"
          >
            {legend.map((item) => (
              <li
                key={item.text}
                className="text-ink-2 flex items-center gap-1.5"
              >
                <span
                  aria-hidden
                  className={cn("size-2 rounded-full", TONE_DOT[item.tone])}
                />
                {item.text}
              </li>
            ))}
          </ul>
        ) : (
          <span />
        )}
        <p className="glass text-ink-3 rounded-2xl border px-3.5 py-2 text-xs font-semibold">
          Drag to move · Ctrl + scroll to zoom · + and − open and close
        </p>
      </div>

      {failed ? (
        <p
          role="alert"
          className="bg-danger-tint text-danger absolute bottom-16 left-1/2 z-30 -translate-x-1/2 rounded-2xl px-4 py-2 text-sm font-semibold shadow-[var(--shadow-3)]"
        >
          That branch could not be opened just now. Try again.
        </p>
      ) : null}

      <Inspector node={custom ? null : chosen} onClose={closeSelected} />
      {custom}
    </div>
  );
}

function NodeCard({
  node,
  selected,
  onSelect,
  onKey,
}: {
  node: GraphNode;
  selected: boolean;
  onSelect: () => void;
  onKey: (key: string) => void;
}) {
  const label = `${node.label}: ${node.title}${node.status ? `, ${node.status.text}` : ""}${node.weight ? `, weight ${node.weight}` : ""}${node.progress ? `, progress ${node.progress}% of target` : ""}`;
  const shell =
    "graph-card group focus-visible:ring-ring/50 relative flex h-full w-full flex-col overflow-hidden rounded-2xl border text-left outline-none focus-visible:ring-3";
  const chosen =
    "border-primary shadow-[0_0_0_3px_var(--brand-tint),var(--shadow-brand)]";

  if (node.kind === "year") {
    return (
      <button
        type="button"
        onClick={onSelect}
        onKeyDown={(event) => onKey(event.key)}
        aria-pressed={selected}
        aria-label={label}
        className={cn(
          shell,
          "border-white/10 px-4 py-3.5 text-white shadow-[var(--shadow-brand)]",
          selected && "ring-4 ring-white/30",
        )}
        style={{ backgroundImage: "var(--brand-gradient)" }}
      >
        <span
          aria-hidden
          className="absolute inset-0"
          style={{
            background:
              "radial-gradient(240px 120px at 0% 0%, rgb(255 255 255 / 0.22), transparent 70%)",
          }}
        />
        <span className="relative flex items-center gap-3">
          <JwDisc size={40} className="ring-2 ring-white/30" />
          <span className="min-w-0">
            <span className="block text-xs font-bold tracking-wide text-white/90 uppercase">
              {node.label}
            </span>
            <span className="block text-lg leading-tight font-extrabold tracking-[-0.02em]">
              {node.title}
            </span>
          </span>
        </span>
        <span className="relative mt-auto text-xs font-semibold text-white/90">
          {node.subtitle}
        </span>
      </button>
    );
  }

  if (node.kind === "person" || node.kind === "above") {
    const above = node.kind === "above";
    return (
      <button
        type="button"
        onClick={onSelect}
        onKeyDown={(event) => onKey(event.key)}
        aria-pressed={selected}
        aria-label={label}
        className={cn(
          shell,
          "px-3.5 py-3 transition-[border-color,box-shadow,transform] duration-200 ease-out",
          above
            ? "bg-card/60 border-border-strong border-dashed"
            : "bg-card border-border hover:border-border-strong shadow-[var(--shadow-2)] hover:-translate-y-0.5",
          node.me &&
            "border-primary/70 shadow-[0_0_0_1px_var(--brand),var(--shadow-brand)]",
          selected && chosen,
        )}
      >
        {node.status ? (
          <span
            aria-hidden
            className={cn(
              "absolute top-3.5 bottom-3.5 left-0 w-[3px] rounded-r-full",
              TONE_RAIL[node.status.tone],
            )}
          />
        ) : null}
        <span className="flex items-center gap-3">
          <span
            aria-hidden
            dir="auto"
            className={cn(
              "flex size-10 shrink-0 items-center justify-center rounded-full text-xs font-extrabold",
              node.me
                ? "text-white shadow-[var(--shadow-brand)]"
                : above
                  ? "bg-muted text-ink-2"
                  : "bg-sidebar text-sidebar-foreground",
            )}
            style={
              node.me ? { backgroundImage: "var(--brand-disc)" } : undefined
            }
          >
            {initials(node.title)}
          </span>
          <span className="min-w-0 flex-1">
            <span className="text-ink-3 block truncate text-xs font-semibold">
              {node.label}
            </span>
            <span
              className="block truncate text-[14px] leading-tight font-extrabold tracking-[-0.01em]"
              dir="auto"
            >
              {node.title}
            </span>
          </span>
        </span>
        {node.meter ? (
          <span className="mt-2.5 flex items-center gap-2">
            <span className="bg-muted h-1.5 min-w-0 flex-1 overflow-hidden rounded-full">
              <span
                className="graph-meter block h-full rounded-full"
                style={{
                  width: `${Math.min(100, Math.max(0, Number(node.meter.value)))}%`,
                  backgroundImage: "var(--brand-gradient)",
                }}
              />
            </span>
            <span className="text-ink-2 text-xs font-bold tabular-nums">
              {node.meter.value}%
            </span>
          </span>
        ) : null}
        <span className="mt-auto flex items-center gap-2 pt-2">
          <span
            className="text-ink-3 min-w-0 flex-1 truncate text-xs"
            dir="auto"
          >
            {above ? node.subtitle : node.subtitle || node.facts[0]?.[1]}
          </span>
          {node.status ? (
            <span
              className={cn(
                "shrink-0 rounded-full px-2 py-0.5 text-xs font-bold",
                TONE_TEXT[node.status.tone],
              )}
            >
              {node.status.text}
            </span>
          ) : null}
        </span>
      </button>
    );
  }

  const Icon = KIND_ICON[node.kind as keyof typeof KIND_ICON] ?? Target;
  return (
    <button
      type="button"
      onClick={onSelect}
      onKeyDown={(event) => onKey(event.key)}
      aria-pressed={selected}
      aria-label={label}
      className={cn(
        shell,
        "bg-card border-border hover:border-border-strong py-3 pr-3 pl-4 shadow-[var(--shadow-2)] transition-[border-color,box-shadow,transform] duration-200 ease-out hover:-translate-y-0.5",
        node.me && "border-primary/70",
        selected && chosen,
      )}
    >
      <span
        aria-hidden
        className={cn(
          "absolute top-3.5 bottom-3.5 left-0 w-[3px] rounded-r-full",
          node.status ? TONE_RAIL[node.status.tone] : "bg-border-strong",
        )}
      />
      <span className="flex items-center gap-2">
        <span
          aria-hidden
          className="bg-brand-tint text-brand-strong flex size-6 shrink-0 items-center justify-center rounded-lg"
        >
          <Icon className="size-3.5" />
        </span>
        <span className="text-ink-3 min-w-0 flex-1 truncate text-xs font-semibold">
          {node.label}
        </span>
        {node.weight ? (
          <span className="bg-muted text-ink-2 rounded-full px-2 py-0.5 text-xs font-bold tabular-nums">
            {node.weight}
          </span>
        ) : null}
      </span>
      <span className="mt-2 flex items-start gap-2">
        <span
          className="line-clamp-2 min-w-0 flex-1 text-[13.5px] leading-snug font-extrabold tracking-[-0.01em]"
          dir="auto"
        >
          {node.title}
        </span>
        {node.progress !== undefined ? (
          <span aria-hidden className="-mt-1 -mr-0.5">
            <ProgressRing value={node.progress} size={44} thickness={4.5} />
          </span>
        ) : null}
      </span>
      <span className="mt-auto flex items-center gap-2 pt-2">
        {node.initials ? (
          <span
            aria-hidden
            className="bg-sidebar text-sidebar-foreground flex size-6 shrink-0 items-center justify-center rounded-full text-xs font-bold"
          >
            {node.initials}
          </span>
        ) : null}
        <span className="text-ink-3 min-w-0 flex-1 truncate text-xs" dir="auto">
          {node.subtitle}
        </span>
        {node.status ? (
          <span
            className={cn(
              "shrink-0 rounded-full px-2 py-0.5 text-xs font-bold",
              TONE_TEXT[node.status.tone],
            )}
          >
            {node.status.text}
          </span>
        ) : null}
      </span>
    </button>
  );
}

/** The selected node's facts, sliding in from the right. */
function Inspector({
  node,
  onClose,
}: {
  node: GraphNode | null;
  onClose: () => void;
}) {
  const [shown, setShown] = useState<GraphNode | null>(node);
  if (node && node !== shown) setShown(node);

  useEffect(() => {
    if (!node) return;
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") onClose();
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [node, onClose]);

  return (
    <aside
      aria-label="Details"
      aria-hidden={!node}
      inert={!node}
      data-open={node ? "true" : "false"}
      className="graph-inspector bg-popover/[0.97] border-border shadow-float absolute top-0 right-0 bottom-0 z-40 flex w-full flex-col border-l backdrop-blur-xl sm:w-[24rem]"
    >
      {shown ? (
        <>
          <div className="border-border flex items-start gap-3 border-b p-5">
            <span
              aria-hidden
              className="flex size-11 shrink-0 items-center justify-center rounded-full text-sm font-extrabold text-white"
              style={{ backgroundImage: "var(--brand-disc)" }}
              dir="auto"
            >
              {shown.kind === "person" || shown.kind === "above"
                ? initials(shown.title)
                : shown.label.slice(0, 1)}
            </span>
            <div className="min-w-0 flex-1">
              <p className="text-ink-3 text-xs font-semibold">{shown.label}</p>
              <h2
                className="mt-0.5 text-lg leading-snug font-extrabold tracking-[-0.02em]"
                dir="auto"
              >
                {shown.title}
              </h2>
              {shown.status ? (
                <span
                  className={cn(
                    "mt-2 inline-flex rounded-full px-2 py-0.5 text-xs font-bold",
                    TONE_TEXT[shown.status.tone],
                  )}
                >
                  {shown.status.text}
                </span>
              ) : null}
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close details"
              className="text-ink-3 hover:bg-surface-2 hover:text-foreground focus-visible:ring-ring/50 flex size-11 items-center justify-center rounded-full outline-none focus-visible:ring-3 md:size-9"
            >
              <X aria-hidden className="size-4" />
            </button>
          </div>
          {shown.progress !== undefined ? (
            <div className="border-border flex items-center gap-4 border-b px-5 py-4">
              <ProgressRing
                value={shown.progress}
                size={64}
                thickness={4.5}
                label="Progress"
              />
            </div>
          ) : null}
          <dl className="flex-1 overflow-y-auto px-5 py-2 text-sm">
            {shown.facts.map(([label, value]) => (
              <div
                key={label}
                className="border-border flex justify-between gap-4 border-b py-2.5 last:border-b-0"
              >
                <dt className="text-ink-3 shrink-0">{label}</dt>
                <dd className="text-right font-semibold" dir="auto">
                  {value}
                </dd>
              </div>
            ))}
          </dl>
          <div className="border-border flex flex-wrap gap-2 border-t p-5">
            {shown.href ? (
              <Link
                href={shown.href}
                className="bg-primary hover:bg-primary-hover focus-visible:ring-ring/50 inline-flex h-11 items-center gap-1.5 rounded-lg px-3.5 text-sm font-semibold text-white outline-none focus-visible:ring-3 md:h-9"
              >
                Open
                <ExternalLink aria-hidden className="size-3.5" />
              </Link>
            ) : null}
            {shown.ref ? (
              <Link
                href={`/cascade/${shown.ref.type}/${shown.ref.id}`}
                className="border-border-strong hover:bg-surface-2 focus-visible:ring-ring/50 inline-flex h-11 items-center rounded-lg border px-3.5 text-sm font-semibold outline-none focus-visible:ring-3 md:h-9"
              >
                See it as a list
              </Link>
            ) : null}
          </div>
        </>
      ) : null}
    </aside>
  );
}
