"use client";

import * as React from "react";
import { Search, X, Loader2 } from "lucide-react";
import { Input } from "@/components/ui/input";
import { taApi } from "@/lib/api";

export type Person = {
  name: string;
  email: string;
  job_title?: string;
  department?: string;
  location?: string;
};

const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

/**
 * Searchable employee picker for the interview panel. The user types part of a
 * name or email, sees matching people from the MS Teams / Entra directory (name,
 * title or team, email), and selects them — the correct email is saved
 * automatically. If the directory can't be reached, it degrades to typing an
 * email and pressing Enter, so the panel can always be set.
 */
export function InterviewerPicker({
  value, onChange, placeholder = "Search people by name or email…",
}: { value: Person[]; onChange: (people: Person[]) => void; placeholder?: string }) {
  const [q, setQ] = React.useState("");
  const [open, setOpen] = React.useState(false);
  const [results, setResults] = React.useState<Person[]>([]);
  const [loading, setLoading] = React.useState(false);
  const [note, setNote] = React.useState("");
  const boxRef = React.useRef<HTMLDivElement>(null);

  // Debounced directory search; skips anyone already on the panel.
  React.useEffect(() => {
    const term = q.trim();
    if (term.length < 2) { setResults([]); setNote(""); return; }
    setLoading(true);
    const id = setTimeout(async () => {
      try {
        const r: any = await taApi.directorySearch(term);
        const chosen = new Set(value.map((p) => p.email.toLowerCase()));
        setResults(((r?.results || []) as Person[]).filter((p) => !chosen.has(p.email.toLowerCase())));
        setNote(r?.directory === "unavailable"
          ? "Directory isn't reachable — type a full email and press Enter."
          : "");
      } catch {
        setResults([]);
        setNote("Couldn't search right now — type a full email and press Enter.");
      } finally {
        setLoading(false);
      }
    }, 220);
    return () => clearTimeout(id);
  }, [q, value]);

  // Close the dropdown on outside click.
  React.useEffect(() => {
    const onDoc = (e: MouseEvent) => {
      if (boxRef.current && !boxRef.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", onDoc);
    return () => document.removeEventListener("mousedown", onDoc);
  }, []);

  const add = (p: Person) => {
    if (!value.some((v) => v.email.toLowerCase() === p.email.toLowerCase())) onChange([...value, p]);
    setQ(""); setResults([]); setOpen(false);
  };
  const addRaw = () => {
    const email = q.trim().toLowerCase();
    if (EMAIL_RE.test(email) && !value.some((v) => v.email.toLowerCase() === email)) {
      onChange([...value, { name: email.split("@")[0].replace(/[._]/g, " "), email }]);
      setQ(""); setResults([]);
    }
  };
  const remove = (email: string) => onChange(value.filter((v) => v.email !== email));

  return (
    <div className="space-y-2" ref={boxRef}>
      {value.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {value.map((p) => (
            <span key={p.email}
              className="inline-flex items-center gap-1.5 rounded-full border border-border bg-muted/40 py-1 pl-2.5 pr-1.5 text-xs">
              <span className="font-medium text-foreground">{p.name}</span>
              <span className="text-muted-foreground">· {p.email}</span>
              <button type="button" onClick={() => remove(p.email)} aria-label={`Remove ${p.name}`}
                className="rounded-full p-0.5 text-muted-foreground hover:bg-muted hover:text-foreground">
                <X className="h-3 w-3" />
              </button>
            </span>
          ))}
        </div>
      )}

      <div className="relative">
        <Search className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
        <Input
          value={q}
          onChange={(e) => { setQ(e.target.value); setOpen(true); }}
          onFocus={() => setOpen(true)}
          onKeyDown={(e) => {
            if (e.key === "Enter") { e.preventDefault(); if (results[0]) add(results[0]); else addRaw(); }
          }}
          placeholder={placeholder}
          className="pl-8"
        />
        {open && q.trim().length >= 2 && (
          <div className="absolute z-30 mt-1 max-h-72 w-full overflow-auto rounded-lg border border-border bg-popover shadow-lg">
            {loading ? (
              <div className="flex items-center gap-2 px-3 py-2.5 text-sm text-muted-foreground">
                <Loader2 className="h-3.5 w-3.5 animate-spin" /> Searching…
              </div>
            ) : results.length === 0 ? (
              <div className="px-3 py-2.5 text-sm text-muted-foreground">{note || "No matching people."}</div>
            ) : (
              results.map((p) => (
                <button type="button" key={p.email} onClick={() => add(p)}
                  className="flex w-full flex-col items-start gap-0.5 border-b border-border/60 px-3 py-2 text-left last:border-0 hover:bg-muted">
                  <span className="truncate text-sm font-medium text-foreground">{p.name}</span>
                  <span className="truncate text-xs text-muted-foreground">
                    {[p.job_title, p.department].filter(Boolean).join(" · ") || "No title on file"}
                  </span>
                  <span className="truncate text-xs text-muted-foreground">{p.email}</span>
                </button>
              ))
            )}
          </div>
        )}
      </div>
      {note && !open && <p className="text-xs text-muted-foreground">{note}</p>}
    </div>
  );
}
