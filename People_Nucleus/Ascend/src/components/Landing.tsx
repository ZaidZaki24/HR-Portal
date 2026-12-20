"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import clsx from "clsx";
import { ArrowRight, Moon, Sun } from "lucide-react";
import { Wordmark } from "./landing/Wordmark";
import { HeroObjects } from "./landing/HeroObjects";

/* ------------------------------- Nav ------------------------------- */

export function LandingNav() {
  const [dark, setDark] = useState(false);
  const [scrolled, setScrolled] = useState(false);

  useEffect(() => {
    // The pre-paint script stamps dark unless the visitor chose otherwise,
    // so reading the stamp is the same as reading the effective theme.
    setDark(document.documentElement.dataset.theme !== "light");
    const onScroll = () => setScrolled(window.scrollY > 8);
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  const toggleTheme = () => {
    const next = !dark;
    setDark(next);
    document.documentElement.dataset.theme = next ? "dark" : "light";
    window.localStorage.setItem("ascend-theme", next ? "dark" : "light");
  };

  return (
    <header className="fixed inset-x-0 top-0 z-50 px-4 pt-4 sm:px-6">
      {/* A floating capsule rather than a full-width bar — it lets the hero
          run to the top of the viewport and gives the page its first shape. */}
      <div
        className={clsx(
          "mx-auto flex h-16 max-w-[1180px] items-center gap-6 rounded-pill px-3 pl-5 transition-[background-color,box-shadow,backdrop-filter] duration-300",
          scrolled
            ? "bg-surface shadow-[var(--shadow-lg),inset_0_0_0_1px_var(--rule)]"
            : "bg-transparent",
        )}
      >
        <Link href="/" aria-label="Ascend — home" className="shrink-0">
          <Wordmark className="text-[1.05rem]" tracking="0.26em" weight={300} />
        </Link>

        <div className="ml-auto flex items-center gap-2">
          <button
            onClick={toggleTheme}
            aria-label="Switch theme"
            className="grid h-10 w-10 cursor-pointer place-items-center rounded-full text-muted transition-colors hover:bg-sunken hover:text-fg"
          >
            {dark ? <Sun size={16} /> : <Moon size={16} />}
          </button>
          <Link
            href="/login"
            className="inline-flex h-11 items-center gap-2 rounded-pill bg-fg px-5 text-support font-semibold text-canvas shadow-sm transition-transform hover:-translate-y-0.5"
          >
            Sign in
          </Link>
        </div>
      </div>

    </header>
  );
}

/* ------------------------------- Hero ------------------------------ */

export function LandingHero() {
  return (
    <section className="relative min-h-[clamp(640px,100svh,1000px)] overflow-hidden pt-36">
      {/* Two slow colour washes drifting behind everything. They are the
          only atmosphere on the page, so they stay very low contrast. */}
      <div aria-hidden className="pointer-events-none absolute inset-0 overflow-hidden">
        <span
          className="glow-drift absolute -left-[15%] -top-[25%] block h-[70vh] w-[70vh] rounded-full opacity-70 blur-[90px]"
          style={{ background: "radial-gradient(circle, var(--brand-soft) 0%, transparent 68%)" }}
        />
        <span
          className="glow-drift absolute -right-[12%] top-[8%] block h-[60vh] w-[60vh] rounded-full opacity-60 blur-[90px]"
          style={{
            background: "radial-gradient(circle, var(--accent-soft) 0%, transparent 68%)",
            animationDelay: "-7s",
          }}
        />
      </div>

      <HeroObjects />

      <div className="relative mx-auto max-w-[1180px] px-5 text-center sm:px-8">
        <h1 className="mx-auto max-w-[16ch] font-display text-[clamp(2.6rem,7.6vw,5.6rem)] font-semibold leading-[0.96] tracking-[-0.04em]">
          <span className="line-mask" style={{ ["--d" as string]: "calc(var(--intro-end) + 120ms)" }}>
            <span>Know where</span>
          </span>
          <span className="line-mask" style={{ ["--d" as string]: "calc(var(--intro-end) + 220ms)" }}>
            <span>you stand.</span>
          </span>
          <span className="line-mask" style={{ ["--d" as string]: "calc(var(--intro-end) + 320ms)" }}>
            <span>
              Then{" "}
              <span className="marker" style={{ ["--d" as string]: "calc(var(--intro-end) + 900ms)" }}>
                close the gap.
              </span>
            </span>
          </span>
        </h1>

        <div
          className="float-in mt-11 flex flex-wrap items-center justify-center gap-3"
          style={{ ["--d" as string]: "calc(var(--intro-end) + 640ms)" }}
        >
          <Link
            href="/login"
            className="group inline-flex h-14 items-center gap-2.5 rounded-pill bg-brand px-8 text-body font-semibold text-onbrand shadow-[0_10px_30px_-10px_var(--brand)] transition-[transform,box-shadow] hover:-translate-y-0.5 hover:shadow-[0_16px_40px_-12px_var(--brand)] active:translate-y-0"
          >
            Open the platform
            <ArrowRight size={17} className="transition-transform group-hover:translate-x-1" />
          </Link>
          <a
            href="#how"
            className="inline-flex h-14 items-center gap-2 rounded-pill bg-surface px-8 text-body font-semibold shadow-[var(--shadow-sm),inset_0_0_0_1px_var(--rule-firm)] transition-transform hover:-translate-y-0.5"
          >
            See the flow
          </a>
        </div>

      </div>
    </section>
  );
}
