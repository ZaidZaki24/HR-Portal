"use client";

import { CornerDownLeft, Search } from "lucide-react";
import { useRouter } from "next/navigation";
import { Dialog } from "radix-ui";
import {
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  useTransition,
  type ComponentType,
  type ReactNode,
} from "react";

import { actAs } from "@/app/actions";
import { paletteKpis, palettePeople } from "@/app/(app)/palette-actions";
import { flipTheme } from "@/components/app-shell/theme-toggle";
import { VenetianLoader } from "@/components/loaders/venetian-loader";
import {
  baseEntries,
  filterEntries,
  GROUP_ORDER,
  type PaletteEntry,
} from "@/lib/palette";
import type { NavItem } from "@/lib/nav";
import type { DevPerson } from "@/lib/session-state";
import { cn } from "@/lib/utils";

const OPEN_EVENT = "pe-open-palette";

/** Opens the palette from anywhere (the top bar's search button). */
function openCommandPalette() {
  window.dispatchEvent(new CustomEvent(OPEN_EVENT));
}

type GlassComponent = ComponentType<{
  children: ReactNode;
  className?: string;
  style?: React.CSSProperties;
  optics?: Record<string, number>;
}>;

/**
 * The liquid-glass lens is loaded when the shell is idle, never on the first
 * paint. With reduced transparency asked for, the panel stays solid.
 */
function useGlass(): GlassComponent | null {
  const [glass, setGlass] = useState<GlassComponent | null>(null);
  useEffect(() => {
    if (window.matchMedia("(prefers-reduced-transparency: reduce)").matches)
      return;
    let cancelled = false;
    const load = () =>
      import("@samasante/liquid-glass")
        .then((module) => {
          if (!cancelled)
            setGlass(() => module.Glass as unknown as GlassComponent);
        })
        .catch(() => {});
    // After the page settles; Safari has no requestIdleCallback.
    const timer = setTimeout(load, 1200);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, []);
  return glass;
}

/**
 * Ctrl+K from anywhere (A-79): go to any destination of the person's role,
 * one of their KPIs, a colleague to give feedback to, or (dev sign-in) act
 * as someone. Opened tens of times a day, often from the keyboard, so it
 * opens and closes with no animation; the glass is its only flourish.
 */
export function CommandPalette({
  items,
  devPeople,
  me,
}: {
  items: NavItem[];
  devPeople: DevPerson[] | null;
  me: string;
}) {
  const router = useRouter();
  const glass = useGlass();
  const [open, setOpen] = useState(false);
  const [glassForOpen, setGlassForOpen] = useState<GlassComponent | null>(null);
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const [kpis, setKpis] = useState<PaletteEntry[]>([]);
  // Colleagues found for a query; used only while that query is typed.
  const [found, setFound] = useState<{ query: string; people: PaletteEntry[] }>(
    { query: "", people: [] },
  );
  const [pending, startTransition] = useTransition();
  const listRef = useRef<HTMLDivElement>(null);
  const listId = useId();

  const base = useMemo(
    () => baseEntries(items, devPeople, me),
    [items, devPeople, me],
  );
  const shown = useMemo(() => {
    const people = found.query === query.trim() ? found.people : [];
    return filterEntries([...base, ...kpis, ...people], query);
  }, [base, kpis, found, query]);

  function show(next: boolean) {
    if (next) {
      // The glass is chosen once per opening, so the panel never remounts.
      setGlassForOpen(() => glass);
      setQuery("");
      setActive(0);
    }
    setOpen(next);
  }

  // Ctrl+K / Cmd+K toggles it; the top bar's button asks for it too.
  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        setOpen((value) => {
          if (!value) {
            setGlassForOpen(() => glass);
            setQuery("");
            setActive(0);
          }
          return !value;
        });
      }
    }
    function onOpen() {
      show(true);
    }
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener(OPEN_EVENT, onOpen);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener(OPEN_EVENT, onOpen);
    };
    // show() only sets state; glass is the dependency that matters.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [glass]);

  // The person's own KPIs, fetched each time it opens.
  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    paletteKpis()
      .then((found) => {
        if (!cancelled) setKpis(found);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [open]);

  // Colleagues by name, a moment after typing stops.
  useEffect(() => {
    const q = query.trim();
    if (!open || q.length < 2) return;
    let cancelled = false;
    const timer = window.setTimeout(() => {
      palettePeople(q)
        .then((people) => {
          if (!cancelled) setFound({ query: q, people });
        })
        .catch(() => {});
    }, 220);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [open, query]);

  useEffect(() => {
    listRef.current
      ?.querySelector<HTMLElement>('[aria-selected="true"]')
      ?.scrollIntoView({ block: "nearest" });
  }, [active, shown]);

  function choose(entry: PaletteEntry | undefined) {
    if (!entry) return;
    setOpen(false);
    if (entry.href) {
      router.push(entry.href);
    } else if (entry.action?.kind === "act-as") {
      const personRef = entry.action.personRef;
      startTransition(async () => {
        await actAs(personRef);
      });
    } else if (entry.action?.kind === "theme") {
      flipTheme();
    }
  }

  function onKeyDown(event: React.KeyboardEvent<HTMLInputElement>) {
    if (event.key === "ArrowDown") {
      event.preventDefault();
      setActive((index) => Math.min(index + 1, shown.length - 1));
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      setActive((index) => Math.max(index - 1, 0));
    } else if (event.key === "Enter") {
      event.preventDefault();
      choose(shown[active]);
    }
  }

  const activeIndex = Math.min(active, Math.max(shown.length - 1, 0));
  const optionId = (index: number) => `${listId}-option-${index}`;
  const Surface = glassForOpen;

  const panel = (
    <div className="flex w-full flex-col">
      <div className="border-border/70 flex items-center gap-3 border-b px-4">
        <Search aria-hidden className="text-ink-3 size-5 shrink-0" />
        <input
          role="combobox"
          aria-expanded
          aria-controls={listId}
          aria-activedescendant={
            shown.length ? optionId(activeIndex) : undefined
          }
          aria-label="Search or jump to"
          autoFocus
          value={query}
          onChange={(event) => {
            setQuery(event.target.value);
            setActive(0);
          }}
          onKeyDown={onKeyDown}
          placeholder="Search or jump to…"
          autoComplete="off"
          spellCheck={false}
          dir="auto"
          className="placeholder:text-ink-3 h-14 min-w-0 flex-1 bg-transparent text-base outline-none"
        />
        <kbd className="border-border text-ink-3 hidden rounded-md border px-1.5 py-0.5 font-mono text-[11px] sm:inline">
          Esc
        </kbd>
      </div>
      <div
        ref={listRef}
        id={listId}
        role="listbox"
        aria-label="Results"
        className="max-h-[min(26rem,58vh)] overflow-y-auto p-2"
      >
        {shown.length === 0 ? (
          <p className="text-ink-3 px-3 py-8 text-center text-sm">
            Nothing matches.
          </p>
        ) : (
          GROUP_ORDER.map((group) => {
            const inGroup = shown
              .map((entry, index) => ({ entry, index }))
              .filter((item) => item.entry.group === group);
            if (inGroup.length === 0) return null;
            return (
              <div key={group} role="group" aria-label={group}>
                <div
                  aria-hidden
                  className="text-ink-3 px-3 pt-2 pb-1 text-xs font-semibold tracking-wide"
                >
                  {group}
                </div>
                {inGroup.map(({ entry, index }) => (
                  <div
                    key={entry.id}
                    id={optionId(index)}
                    role="option"
                    aria-selected={index === activeIndex}
                    onMouseMove={() => setActive(index)}
                    onClick={() => choose(entry)}
                    className={cn(
                      "flex min-h-11 cursor-pointer items-center gap-3 rounded-lg px-3 py-2 text-sm",
                      index === activeIndex
                        ? "bg-brand-tint text-brand-strong"
                        : "text-foreground",
                    )}
                  >
                    <span
                      className="min-w-0 flex-1 truncate"
                      dir="auto"
                      title={entry.label}
                    >
                      {entry.label}
                    </span>
                    {entry.hint ? (
                      <span
                        title={entry.hint}
                        className={cn(
                          "max-w-[45%] shrink-0 truncate text-xs",
                          index === activeIndex
                            ? "text-brand-strong/80"
                            : "text-ink-3",
                        )}
                      >
                        {entry.hint}
                      </span>
                    ) : null}
                    {index === activeIndex ? (
                      <CornerDownLeft aria-hidden className="size-3.5" />
                    ) : null}
                  </div>
                ))}
              </div>
            );
          })
        )}
      </div>
      <div className="border-border/70 text-ink-3 hidden items-center gap-3 border-t px-4 py-2 text-xs sm:flex">
        <span>↑↓ move</span>
        <span>Enter open</span>
        <span>Ctrl K close</span>
      </div>
    </div>
  );

  return (
    <>
      {pending ? (
        <span className="fixed right-4 bottom-44 z-50 md:right-40 md:bottom-4">
          <VenetianLoader label="Switching person" />
        </span>
      ) : null}
      <Dialog.Root open={open} onOpenChange={show}>
        <Dialog.Portal>
          <Dialog.Overlay className="bg-sidebar/45 fixed inset-0 z-50" />
          <Dialog.Content
            aria-describedby={undefined}
            className="fixed top-[10vh] left-1/2 z-50 w-[min(40rem,calc(100vw-1.5rem))] -translate-x-1/2 outline-none"
          >
            <Dialog.Title className="sr-only">Command palette</Dialog.Title>
            {Surface ? (
              <Surface
                className="shadow-float block w-full rounded-2xl border border-[var(--glass-border)]"
                style={{
                  background:
                    "color-mix(in oklab, var(--popover) 82%, transparent)",
                }}
                optics={{
                  frost: 14,
                  dispersion: 0.12,
                  strength: 0.18,
                  brightness: 0.04,
                }}
              >
                {panel}
              </Surface>
            ) : (
              <div className="bg-popover border-border shadow-float rounded-2xl border">
                {panel}
              </div>
            )}
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>
    </>
  );
}

/** The top bar's way in: a search field on desktop, an icon on phones. */
export function CommandPaletteButton() {
  return (
    <button
      type="button"
      onClick={openCommandPalette}
      className="border-border bg-card text-ink-3 hover:border-border-strong hover:text-ink-2 focus-visible:ring-ring/50 inline-flex size-11 items-center justify-center gap-2 rounded-full border text-sm transition-colors duration-150 outline-none focus-visible:ring-3 md:h-9 md:w-64 md:justify-start md:px-3"
    >
      <Search aria-hidden className="size-4 shrink-0" />
      {/* The name comes from this text (WCAG 2.5.3, label in name): read by
          screen readers on a phone, shown from md up. */}
      <span className="sr-only md:not-sr-only md:flex-1 md:text-left">
        Search or jump to…
      </span>
      <kbd className="border-border hidden rounded border px-1 font-mono text-[10px] md:inline">
        Ctrl K
      </kbd>
    </button>
  );
}
