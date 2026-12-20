"use client";

/**
 * Careers design kit — one shell and one set of atoms for the whole candidate
 * side, so every page (roles, job, apply, auth, tracker) shares the same frame,
 * type, and spacing. Brand: Jazz magenta on a faint magenta-tinted ground, with
 * Bricolage Grotesque for display and Inter for body.
 */

import * as React from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { careersToken } from "@/lib/api";

// Shared layout tokens — used verbatim so pages line up to the same grid.
export const container = "mx-auto w-full max-w-5xl px-6";
export const display = "font-[family-name:var(--font-display),ui-sans-serif,sans-serif]";
export const BRAND = "#b91372";

export function CareersShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname() || "";
  const [signedIn, setSignedIn] = React.useState(false);
  React.useEffect(() => setSignedIn(!!careersToken.get()), [pathname]);

  const nav = [
    { href: "/careers", label: "Open roles", active: pathname === "/careers" || pathname.startsWith("/apply") },
    ...(signedIn ? [{ href: "/careers/applications", label: "My applications", active: pathname.startsWith("/careers/applications") }] : []),
  ];

  return (
    <div className="flex min-h-screen flex-col bg-[#faf8fa] text-[#1a1418] antialiased">
      <header className="sticky top-0 z-20 border-b border-[#ece7ea] bg-[#faf8fa]/85 backdrop-blur">
        <div className={`${container} flex h-16 items-center justify-between gap-4`}>
          <Link href="/careers" className="flex items-center gap-2.5">
            <img src="/jazzworld_logo.jpeg" alt="JazzWorld" className="h-9 w-9 rounded-full" />
            <span className="h-4 w-px bg-[#e0d8dd]" />
            <span className="text-sm font-medium text-[#6b6169]">Careers</span>
          </Link>
          <nav className="flex items-center gap-1 text-sm">
            {nav.map((n) => (
              <Link key={n.href} href={n.href}
                className={`rounded-full px-3 py-1.5 font-medium transition-colors ${
                  n.active ? "bg-[#fbe9f3] text-[#b91372]" : "text-[#6b6169] hover:text-[#1a1418]"}`}>
                {n.label}
              </Link>
            ))}
            {signedIn ? (
              <button onClick={() => { careersToken.clear(); window.location.href = "/careers"; }}
                className="ml-1 rounded-full px-3 py-1.5 font-medium text-[#6b6169] transition-colors hover:text-[#1a1418]">
                Sign out
              </button>
            ) : (
              <Link href="/careers/login"
                className="ml-1 rounded-full bg-[#1a1418] px-4 py-1.5 font-medium text-white transition-colors hover:bg-[#b91372]">
                Sign in
              </Link>
            )}
          </nav>
        </div>
      </header>

      <div className="flex-1">{children}</div>

      <footer className="mt-16 border-t border-[#ece7ea]">
        <div className={`${container} flex items-center justify-between gap-2 py-7 text-xs text-[#9a909a]`}>
          <span>© {new Date().getFullYear()} JazzWorld · Careers</span>
        </div>
      </footer>
    </div>
  );
}

// ── Form field (used by auth + apply) ──────────────────────────────────────
export function CField({ label, value, onChange, type = "text", placeholder, hint, required }: {
  label: string; value: any; onChange: (e: any) => void;
  type?: string; placeholder?: string; hint?: string; required?: boolean;
}) {
  return (
    <label className="block">
      <span className="mb-1.5 block text-sm font-medium text-[#3a333a]">
        {label}{required && <span className="text-[#b91372]"> *</span>}
      </span>
      <input type={type} value={value || ""} onChange={onChange} placeholder={placeholder}
        className="w-full rounded-xl border border-[#ded6dc] bg-white px-3.5 py-2.5 text-sm outline-none transition
                   placeholder:text-[#b3a9b1] focus:border-[#b91372] focus:ring-4 focus:ring-[#b91372]/12" />
      {hint && <span className="mt-1 block text-xs text-[#9a909a]">{hint}</span>}
    </label>
  );
}

// ── Primary / secondary button ──────────────────────────────────────────────
export function Btn({ children, variant = "primary", className = "", ...rest }: {
  children: React.ReactNode; variant?: "primary" | "outline" | "ghost";
} & React.ButtonHTMLAttributes<HTMLButtonElement>) {
  const base = "inline-flex items-center justify-center gap-2 rounded-xl px-5 py-2.5 text-sm font-semibold transition-colors disabled:opacity-55 disabled:cursor-not-allowed";
  const styles = {
    primary: "bg-[#b91372] text-white hover:bg-[#a01064]",
    outline: "border border-[#ded6dc] bg-white text-[#1a1418] hover:border-[#b91372] hover:text-[#b91372]",
    ghost: "text-[#6b6169] hover:text-[#1a1418]",
  }[variant];
  return <button className={`${base} ${styles} ${className}`} {...rest}>{children}</button>;
}

// ── Meta chip (location / grade / type) ─────────────────────────────────────
export function Chip({ children }: { children: React.ReactNode }) {
  return (
    <span className="inline-flex items-center gap-1.5 rounded-full border border-[#ece7ea] bg-white px-3 py-1 text-xs font-medium text-[#6b6169]">
      {children}
    </span>
  );
}

// ── Application status → colour + label ─────────────────────────────────────
export const STATUS: Record<string, { label: string; dot: string; pill: string }> = {
  APPLIED:     { label: "Applied",      dot: "bg-plum-500",     pill: "bg-plum-50 text-plum-700 ring-plum-600/15" },
  REVIEW:      { label: "In review",    dot: "bg-amber-500",   pill: "bg-amber-50 text-amber-700 ring-amber-600/15" },
  INVITED:     { label: "Interview",    dot: "bg-plum-500",  pill: "bg-plum-50 text-plum-700 ring-plum-600/15" },
  SHORTLISTED: { label: "Shortlisted",  dot: "bg-emerald-500", pill: "bg-emerald-50 text-emerald-700 ring-emerald-600/15" },
  REJECTED:    { label: "Not selected", dot: "bg-rose-500",    pill: "bg-rose-50 text-rose-700 ring-rose-600/15" },
};

export function StatusPill({ status }: { status?: string }) {
  const s = STATUS[(status || "").toUpperCase()] || { label: (status || "—").toLowerCase(), pill: "bg-neutral-100 text-neutral-600 ring-neutral-500/15" };
  return (
    <span className={`inline-flex items-center rounded-full px-2.5 py-1 text-xs font-semibold ring-1 ring-inset ${s.pill}`}>
      {s.label}
    </span>
  );
}

// ── Application stage pipeline ──────────────────────────────────────────────
// Where the candidate is in the hiring journey, derived from status.
const STAGES = ["Applied", "Screening", "Culture fit", "Interview", "Decision"];
function stageIndex(status?: string): { reached: number; failed: boolean } {
  const s = (status || "").toUpperCase();
  if (s === "REJECTED") return { reached: 1, failed: true };
  if (s === "SHORTLISTED") return { reached: 5, failed: false };
  if (s === "INVITED") return { reached: 4, failed: false };
  if (s === "REVIEW") return { reached: 2, failed: false };
  return { reached: 1, failed: false }; // APPLIED / new
}

export function StagePipeline({ status }: { status?: string }) {
  const { reached, failed } = stageIndex(status);
  return (
    <ol className="flex items-center gap-1.5">
      {STAGES.map((label, i) => {
        const done = i < reached;
        const isFail = failed && i === reached - 1;
        return (
          <React.Fragment key={label}>
            <li className="flex items-center gap-1.5">
              <span className={`h-2 w-2 shrink-0 rounded-full ${
                isFail ? "bg-rose-500" : done ? "bg-[#b91372]" : "bg-[#e3dbe0]"}`} />
              <span className={`hidden text-[11px] font-medium sm:inline ${
                isFail ? "text-rose-600" : done ? "text-[#1a1418]" : "text-[#b3a9b1]"}`}>{label}</span>
            </li>
            {i < STAGES.length - 1 && (
              <span className={`h-px w-4 ${i < reached - 1 ? "bg-[#b91372]/40" : "bg-[#e3dbe0]"}`} />
            )}
          </React.Fragment>
        );
      })}
    </ol>
  );
}
