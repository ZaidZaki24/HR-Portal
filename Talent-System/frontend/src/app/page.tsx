import { Fragment, type CSSProperties } from "react";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { ThemeToggle } from "@/components/layout/theme-toggle";
import { RotatingWord } from "@/components/layout/rotating-word";
import { HeroBackdrop } from "@/components/layout/hero-backdrop";

// stagger helper: sets the per-element entrance delay CSS variable
const d = (ms: number): CSSProperties => ({ ["--d"]: `${ms}ms` } as CSSProperties);

const LEAD = ["HR,", "run", "by", "a", "team", "of"];

export default function LandingPage() {
  return (
    <div className="min-h-screen bg-background text-foreground">
      {/* ─── Cinematic hero: focus-pull beam + assembling headline ────────── */}
      <section className="relative min-h-screen overflow-hidden">
        <HeroBackdrop />

        {/* Nav */}
        <header className="relative z-30">
          <div className="mx-auto flex h-20 max-w-6xl items-center justify-between px-6">
            <Link href="/" className="text-[15px] font-semibold uppercase tracking-[0.3em] text-foreground">
              Nucleus
            </Link>
            <div className="flex items-center gap-2">
              <ThemeToggle />
              <Button variant="ghost" asChild><Link href="/login">Sign in</Link></Button>
              <Button asChild className="bg-foreground text-background hover:bg-foreground/90">
                <Link href="/signup">Sign up</Link>
              </Button>
            </div>
          </div>
        </header>

        {/* Content */}
        <div className="relative z-10 mx-auto flex min-h-[calc(100vh-5rem)] max-w-6xl flex-col px-6">
          <div className="flex flex-1 items-center justify-center lg:justify-end">
            <h1 className="max-w-[15ch] text-center text-[2.75rem] font-semibold leading-[1.04] tracking-[-0.02em] text-foreground/90 sm:text-6xl lg:text-right lg:text-[5.25rem]">
              {LEAD.map((w, i) => (
                <Fragment key={i}>
                  <span className="hero-word" style={d(i * 70)}>{w}</span>{" "}
                </Fragment>
              ))}
              <RotatingWord delayMs={420} />
              <span className="hero-word" style={d(490)}>.</span>
            </h1>
          </div>
          <div className="flex flex-col gap-6 pb-12 sm:flex-row sm:items-end sm:justify-between">
            <p className="hero-in order-2 text-[11px] font-medium uppercase tracking-[0.18em] text-foreground/40 sm:order-1" style={d(760)}>
              © 2026 Nucleus
            </p>
            <p className="hero-in order-1 max-w-sm text-sm leading-relaxed text-foreground/65 sm:order-2 sm:text-right" style={d(660)}>
              Autonomous agents run hiring, culture and onboarding on one intelligent core, so
              every decision is fast, fair and defensible.
            </p>
          </div>
        </div>
      </section>
    </div>
  );
}
