"use client";

import { Check, Search } from "lucide-react";
import { useId, useState, type KeyboardEvent } from "react";

import { VenetianLoader } from "@/components/loaders/venetian-loader";
import { PersonAvatar } from "@/components/people/person-avatar";
import {
  matchesPerson,
  PERSON_GROUPS,
  personGroup,
  roleSummary,
  type PersonGroupId,
} from "@/lib/people";
import type { DevPerson } from "@/lib/session";
import { cn } from "@/lib/utils";

const MAX_SHOWN = 60;

/**
 * A searchable list of people, grouped by role, driven from the keyboard:
 * type to filter, arrows to move, Enter to choose. Follows the ARIA combobox
 * pattern (focus stays in the search box; the active row is announced through
 * aria-activedescendant), so it works the same in a popover or on a page.
 */
export function PersonList({
  people,
  current,
  pendingRef,
  onChoose,
  showGroupFilter = false,
  autoFocus = false,
  className,
  listClassName,
}: {
  people: DevPerson[];
  current?: string;
  /** The person being switched to, shown with a loader. */
  pendingRef?: string | null;
  onChoose: (personRef: string) => void;
  showGroupFilter?: boolean;
  autoFocus?: boolean;
  className?: string;
  listClassName?: string;
}) {
  const baseId = useId();
  const listId = `${baseId}-list`;
  const [query, setQuery] = useState("");
  const [group, setGroup] = useState<PersonGroupId | "all">("all");
  const [active, setActive] = useState(0);

  const inGroup = (person: DevPerson) =>
    group === "all" || personGroup(person.roles) === group;
  const matching = people.filter(
    (person) => matchesPerson(person, query) && inGroup(person),
  );
  // In group order, capped so a real organisation (about 3,000 people)
  // stays quick to render; typing narrows the list.
  const ordered = PERSON_GROUPS.flatMap((g) =>
    matching.filter((person) => personGroup(person.roles) === g.id),
  );
  const flat = ordered.slice(0, MAX_SHOWN);
  const hidden = ordered.length - flat.length;
  const sections = PERSON_GROUPS.map((g) => ({
    ...g,
    people: flat.filter((person) => personGroup(person.roles) === g.id),
  })).filter((section) => section.people.length);
  const activeIndex = Math.min(active, Math.max(flat.length - 1, 0));
  const optionId = (ref: string) => `${baseId}-opt-${ref}`;
  const activeRef = flat[activeIndex]?.person_ref;

  const counts = Object.fromEntries(
    PERSON_GROUPS.map((g) => [
      g.id,
      people.filter(
        (person) =>
          matchesPerson(person, query) && personGroup(person.roles) === g.id,
      ).length,
    ]),
  ) as Record<PersonGroupId, number>;
  const allCount = people.filter((person) =>
    matchesPerson(person, query),
  ).length;

  function moveTo(index: number) {
    if (!flat.length) return;
    const next = (index + flat.length) % flat.length;
    setActive(next);
    document
      .getElementById(optionId(flat[next].person_ref))
      ?.scrollIntoView({ block: "nearest" });
  }

  function onKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === "ArrowDown") {
      event.preventDefault();
      moveTo(activeIndex + 1);
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      moveTo(activeIndex - 1);
    } else if (event.key === "PageDown") {
      event.preventDefault();
      moveTo(Math.min(activeIndex + 5, flat.length - 1));
    } else if (event.key === "PageUp") {
      event.preventDefault();
      moveTo(Math.max(activeIndex - 5, 0));
    } else if (event.key === "Enter" && activeRef) {
      event.preventDefault();
      onChoose(activeRef);
    }
  }

  return (
    <div className={cn("flex min-h-0 flex-col gap-3", className)}>
      <div className="relative">
        <Search
          aria-hidden
          className="text-muted-foreground pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2"
        />
        <input
          type="text"
          role="combobox"
          aria-label="Search people by name, role or unit"
          aria-expanded="true"
          aria-controls={listId}
          aria-autocomplete="list"
          aria-activedescendant={activeRef ? optionId(activeRef) : undefined}
          autoFocus={autoFocus}
          value={query}
          onChange={(event) => {
            setQuery(event.target.value);
            setActive(0);
          }}
          onKeyDown={onKeyDown}
          placeholder="Name, role or unit"
          dir="auto"
          className="border-input bg-background placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-ring/50 h-11 w-full rounded-lg border pr-3 pl-9 text-base outline-none focus-visible:ring-3 sm:h-9 md:text-sm"
        />
      </div>

      {showGroupFilter ? (
        <div role="group" aria-label="Show" className="flex flex-wrap gap-1.5">
          {[
            { id: "all" as const, label: "Everyone", count: allCount },
            ...PERSON_GROUPS.map((g) => ({
              id: g.id,
              label: g.label,
              count: counts[g.id],
            })),
          ].map((chip) => (
            <button
              key={chip.id}
              type="button"
              aria-pressed={group === chip.id}
              onClick={() => {
                setGroup(chip.id);
                setActive(0);
              }}
              className={cn(
                "border-border text-muted-foreground hover:text-foreground focus-visible:ring-ring/50 inline-flex min-h-9 shrink-0 items-center gap-1.5 rounded-full border px-3 text-xs transition-colors outline-none focus-visible:ring-3 active:scale-[0.98] pointer-coarse:min-h-11",
                group === chip.id &&
                  "bg-brand-tint text-brand-strong hover:text-brand-strong border-brand/30",
              )}
            >
              {chip.label}
              <span className="font-normal tabular-nums">{chip.count}</span>
            </button>
          ))}
        </div>
      ) : null}

      <div
        id={listId}
        role="listbox"
        aria-label="People"
        className={cn(
          "min-h-0 overflow-y-auto overscroll-contain [--list-bg:var(--popover)]",
          listClassName,
        )}
      >
        {sections.length ? (
          sections.map((section) => {
            const headingId = `${baseId}-group-${section.id}`;
            return (
              <div
                key={section.id}
                role="group"
                aria-labelledby={headingId}
                className="pb-2 last:pb-0"
              >
                <div
                  id={headingId}
                  className="text-muted-foreground sticky top-0 z-10 bg-(--list-bg) px-2 py-1.5 text-xs font-medium"
                >
                  {section.label}
                </div>
                {section.people.map((person) => {
                  const isActive = person.person_ref === activeRef;
                  const isCurrent = person.person_ref === current;
                  const isPending = person.person_ref === pendingRef;
                  return (
                    <div
                      key={person.person_ref}
                      id={optionId(person.person_ref)}
                      role="option"
                      aria-selected={isCurrent}
                      data-active={isActive || undefined}
                      onMouseMove={() => setActive(flat.indexOf(person))}
                      onClick={() => onChoose(person.person_ref)}
                      className={cn(
                        "group flex min-h-12 cursor-pointer items-center gap-3 rounded-md px-2 py-1.5 select-none",
                        "data-active:bg-secondary",
                      )}
                    >
                      <PersonAvatar
                        name={person.display_name}
                        className="group-data-active:bg-background"
                      />
                      <span className="flex min-w-0 flex-1 flex-col">
                        <span
                          className="truncate text-sm"
                          dir="auto"
                          title={person.display_name}
                        >
                          {person.display_name}
                        </span>
                        <span
                          className="text-muted-foreground truncate text-xs"
                          title={`${roleSummary(person.roles)} · ${person.unit_name}`}
                        >
                          {roleSummary(person.roles)}
                          <span className="sr-only">, </span>
                          <span aria-hidden> · </span>
                          {person.unit_name}
                        </span>
                      </span>
                      {isPending ? (
                        <VenetianLoader
                          label={`Switching to ${person.display_name}`}
                        />
                      ) : isCurrent ? (
                        <Check
                          aria-hidden
                          className="text-brand size-4 shrink-0"
                        />
                      ) : null}
                    </div>
                  );
                })}
              </div>
            );
          })
        ) : (
          <p className="text-muted-foreground px-2 py-6 text-center text-sm">
            {query.trim()
              ? `No one matches “${query.trim()}”.`
              : "No one in this group."}
          </p>
        )}
      </div>
      {hidden > 0 ? (
        <p className="text-muted-foreground px-2 text-xs" aria-live="polite">
          Showing {flat.length} of {ordered.length}.
        </p>
      ) : null}
    </div>
  );
}
