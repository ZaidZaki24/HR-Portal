"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import {
  Briefcase,
  Users,
  Video,
  Plus,
  Sparkles,
  Moon,
  Sun,
  ArrowRight,
} from "lucide-react";
import { useTheme } from "next-themes";
import {
  CommandDialog,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  CommandSeparator,
  CommandShortcut,
} from "@/components/ui/command";
import { isLineManager, navSectionsForRole } from "@/config/nav";
import { getRole } from "@/lib/api";
import { candidates } from "@/lib/data/candidates";
import { jobs } from "@/lib/data/jobs";

export function CommandPalette({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
}) {
  const router = useRouter();
  const { setTheme, resolvedTheme } = useTheme();
  const [role, setRole] = React.useState<string | null>(null);
  React.useEffect(() => { setRole(getRole()); }, [open]);
  const navItems = navSectionsForRole(role).flatMap((s) => s.items);
  // Managers only reach their four pages, so the HR shortcuts and the HR
  // candidate / job lists are left out for them.
  const manager = isLineManager(role);

  const go = (href: string) => {
    onOpenChange(false);
    router.push(href);
  };

  return (
    <CommandDialog open={open} onOpenChange={onOpenChange}>
      <CommandInput placeholder="Search jobs, candidates, actions…" />
      <CommandList>
        <CommandEmpty>No results found.</CommandEmpty>

        <CommandGroup heading="Quick actions">
          {manager ? (
            <CommandItem onSelect={() => go("/talent-acquisition/new")}>
              <Plus /> Raise a requisition
            </CommandItem>
          ) : (
            <>
              <CommandItem onSelect={() => go("/jobs/new")}>
                <Plus /> Create new job <CommandShortcut>⌘J</CommandShortcut>
              </CommandItem>
              <CommandItem onSelect={() => go("/candidates")}>
                <Users /> Add candidate
              </CommandItem>
              <CommandItem onSelect={() => go("/interviews/schedule")}>
                <Video /> Schedule interview
              </CommandItem>
            </>
          )}
        </CommandGroup>

        <CommandSeparator />

        <CommandGroup heading="Navigate">
          {navItems.map((item) => (
            <CommandItem key={item.href} onSelect={() => go(item.href)}>
              <item.icon /> {item.label}
              <ArrowRight className="ml-auto h-3.5 w-3.5 opacity-0 data-[selected=true]:opacity-100" />
            </CommandItem>
          ))}
        </CommandGroup>

        {!manager && (
          <>
            <CommandSeparator />

            <CommandGroup heading="Candidates">
              {candidates.slice(0, 6).map((c) => (
                <CommandItem key={c.id} value={`${c.name} ${c.jobTitle}`} onSelect={() => go(`/candidates/${c.id}`)}>
                  <Users /> {c.name}
                  <span className="ml-2 text-xs text-muted-foreground">{c.jobTitle}</span>
                </CommandItem>
              ))}
            </CommandGroup>

            <CommandSeparator />

            <CommandGroup heading="Jobs">
              {jobs.slice(0, 5).map((j) => (
                <CommandItem key={j.id} value={`${j.title} ${j.department}`} onSelect={() => go(`/jobs/${j.id}`)}>
                  <Briefcase /> {j.title}
                  <span className="ml-2 text-xs text-muted-foreground">{j.department}</span>
                </CommandItem>
              ))}
            </CommandGroup>
          </>
        )}

        <CommandSeparator />

        <CommandGroup heading="Preferences">
          <CommandItem
            onSelect={() => {
              setTheme(resolvedTheme === "dark" ? "light" : "dark");
              onOpenChange(false);
            }}
          >
            {resolvedTheme === "dark" ? <Sun /> : <Moon />} Toggle theme
          </CommandItem>
          {!manager && (
            <CommandItem onSelect={() => go("/help")}>
              <Sparkles /> Help & documentation
            </CommandItem>
          )}
        </CommandGroup>
      </CommandList>
    </CommandDialog>
  );
}
