"use client";

import { ChevronsUpDown, LogOut } from "lucide-react";
import { useState, useTransition } from "react";

import { actAs, stopActing } from "@/app/actions";
import { VenetianLoader } from "@/components/loaders/venetian-loader";
import { PersonAvatar } from "@/components/people/person-avatar";
import { PersonList } from "@/components/people/person-list";
import { Button } from "@/components/ui/button";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { headlineRole } from "@/lib/people";
import type { DevPerson } from "@/lib/session";

/**
 * Dev sign-in only: act as anyone in the made-up organisation. Replaced by
 * Microsoft sign-in (Proposal B). The backend decides what the chosen person
 * may see; this only picks who to ask as. The trigger always shows who the
 * server says you are, never a person before the switch has happened.
 * Ctrl+K belongs to the command palette, which also offers "Act as" (A-79).
 */
export function PersonSwitcher({
  people,
  current,
}: {
  people: DevPerson[];
  current: string;
}) {
  const [open, setOpen] = useState(false);
  const [pendingRef, setPendingRef] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const me = people.find((person) => person.person_ref === current);

  function choose(personRef: string) {
    setOpen(false);
    if (personRef === current) return;
    setPendingRef(personRef);
    startTransition(async () => {
      await actAs(personRef);
      setPendingRef(null);
    });
  }

  const switchingTo = people.find((p) => p.person_ref === pendingRef);

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          variant="ghost"
          aria-busy={pending}
          data-testid="person-switcher"
          className="h-11 max-w-[42vw] gap-2 px-1.5 sm:h-10 sm:max-w-72 sm:px-2"
        >
          <span className="sr-only">Acting as </span>
          <PersonAvatar name={me?.display_name ?? "?"} tone="you" />
          <span className="flex min-w-0 flex-col items-start text-left leading-tight">
            <span className="max-w-full truncate text-sm" dir="auto">
              {me?.display_name ?? current}
            </span>
            <span className="text-muted-foreground hidden max-w-full truncate text-xs font-normal sm:block">
              {pending && switchingTo
                ? `Switching to ${switchingTo.display_name}`
                : headlineRole(me?.roles ?? [])}
            </span>
          </span>
          {pending ? (
            <VenetianLoader label="Switching person" />
          ) : (
            <ChevronsUpDown
              aria-hidden
              className="text-muted-foreground size-3.5"
            />
          )}
        </Button>
      </PopoverTrigger>
      <PopoverContent
        align="end"
        // Opened tens of times a day, often from the keyboard: no animation.
        className="w-[min(24rem,calc(100vw-2rem))] gap-0 p-0 data-closed:animate-none data-open:animate-none"
      >
        <PersonList
          people={people}
          current={current}
          onChoose={choose}
          autoFocus
          className="p-2"
          listClassName="max-h-[min(22rem,55vh)]"
        />
        <div className="border-border text-muted-foreground flex items-center justify-between gap-2 border-t px-2 py-1.5 text-xs">
          <span className="hidden items-center gap-1 sm:flex">
            <kbd className="border-border bg-secondary rounded border px-1 font-mono text-[10px]">
              ↑↓
            </kbd>
            move
            <kbd className="border-border bg-secondary ml-2 rounded border px-1 font-mono text-[10px]">
              Enter
            </kbd>
            choose
          </span>
          <Button
            variant="ghost"
            size="sm"
            className="ml-auto"
            onClick={() => {
              setOpen(false);
              startTransition(() => stopActing());
            }}
          >
            <LogOut aria-hidden />
            Stop acting
          </Button>
        </div>
      </PopoverContent>
    </Popover>
  );
}

/** The sign-in screen's version: the same list, open on the page. */
export function PersonChooser({ people }: { people: DevPerson[] }) {
  const [pendingRef, setPendingRef] = useState<string | null>(null);
  const [, startTransition] = useTransition();

  return (
    <PersonList
      people={people}
      pendingRef={pendingRef}
      showGroupFilter
      autoFocus
      onChoose={(personRef) => {
        if (pendingRef) return;
        setPendingRef(personRef);
        startTransition(async () => {
          await actAs(personRef);
        });
      }}
      listClassName="[--list-bg:var(--card)] max-h-[52vh] sm:max-h-[26rem]"
    />
  );
}
