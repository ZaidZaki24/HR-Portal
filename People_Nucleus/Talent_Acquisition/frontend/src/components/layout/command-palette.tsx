"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import {
  Briefcase,
  Users,
  Video,
  Plus,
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
import { useQuery } from "@tanstack/react-query";
import { isEmployee, isLineManager, navSectionsForRole } from "@/config/nav";
import { candidatesApi, getRole, jobsApi } from "@/lib/api";
import { useMyPermissions } from "@/lib/permissions";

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
  const { data: perms } = useMyPermissions();
  const navItems = navSectionsForRole(role, null, perms).flatMap((s) => s.items);
  // Managers only reach their four pages, so the HR shortcuts and the HR
  // candidate / job lists are left out for them.
  const manager = isLineManager(role);
  // Real candidates and jobs (these were built-in demo records, so choosing
  // one opened "not found"). Loaded only while the palette is open, for HR.
  const staff = !!role && !manager && !isEmployee(role);
  const candQ = useQuery({
    queryKey: ["palette-candidates"], enabled: open && staff, staleTime: 60_000,
    queryFn: () => candidatesApi.list() as Promise<any[]>,
  });
  const jobQ = useQuery({
    queryKey: ["palette-jobs"], enabled: open && staff, staleTime: 60_000,
    queryFn: () => jobsApi.list() as Promise<any[]>,
  });
  const candidates = (candQ.data || []).map((c) => ({
    id: c.candidate_id as string, name: (c.name || c.email || "Candidate") as string, jobTitle: (c.job_title || "") as string,
  }));
  const jobs = (jobQ.data || []).map((j) => ({
    id: (j.job_id || j.id) as string, title: (j.title || "Job") as string, department: (j.department || "") as string,
  })).filter((j) => j.id);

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
              <CommandItem onSelect={() => go("/teams-interviews")}>
                <Video /> Schedule a Teams interview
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

        {staff && (
          <>
            <CommandSeparator />

            <CommandGroup heading="Candidates">
              {candidates.slice(0, 50).map((c) => (
                <CommandItem key={c.id} value={`${c.name} ${c.jobTitle}`} onSelect={() => go(`/candidates/${c.id}`)}>
                  <Users /> {c.name}
                  <span className="ml-2 text-xs text-muted-foreground">{c.jobTitle}</span>
                </CommandItem>
              ))}
            </CommandGroup>

            <CommandSeparator />

            <CommandGroup heading="Jobs">
              {jobs.slice(0, 50).map((j) => (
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
        </CommandGroup>
      </CommandList>
    </CommandDialog>
  );
}
