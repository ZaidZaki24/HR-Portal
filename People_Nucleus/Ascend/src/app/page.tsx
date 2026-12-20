import Link from "next/link";
import { ArrowRight, BarChart3, Gauge, Route as RouteIcon, ShieldCheck, Sparkles } from "lucide-react";
import { LandingHero, LandingNav } from "@/components/Landing";
import { Curtain, Marquee, RevealProvider } from "@/components/landing/Motion";
import { StarDiagram, type StarPoint } from "@/components/landing/StarDiagram";
import { Staircase } from "@/components/landing/Staircase";
import { Wordmark } from "@/components/landing/Wordmark";
import { getCompetencies } from "@/lib/store";

export const dynamic = "force-dynamic";

/* Five propositions, five points on the star. The accents cycle so the
   figure states the whole colour system rather than one hue of it. */
const STAR: StarPoint[] = [
  { icon: Gauge, tone: "brand", title: "Measure before you prescribe" },
  { icon: RouteIcon, tone: "accent", title: "A journey, not a catalogue" },
  { icon: Sparkles, tone: "highlight", title: "Honest about time" },
  { icon: BarChart3, tone: "accent", title: "Ask your data a question" },
  { icon: ShieldCheck, tone: "brand", title: "Role-based by design" },
];

const STEPS = [
  "Choose competencies",
  "Assess adaptively",
  "Read the diagnosis",
  "Set the goal",
  "Learn and adapt",
];

/** The phrase that drifts across the middle section, and its separator. */
const RIBBON = "the exact climb that closes it";

export default async function LandingPage() {
  const competencies = await getCompetencies();
  const names = competencies.map((c) => c.name);

  return (
    <>
      <Curtain />
      <RevealProvider>
        <div className="min-h-screen overflow-x-clip bg-canvas">
          <LandingNav />

          <LandingHero />

          {/* ===================== Framework marquee ===================== *
              The real framework, moving. Proof that the platform runs on a
              named competency model rather than generic topics. */}
          <section className="border-y border-rule bg-surface py-5">
            <Marquee duration={44}>
              {names.map((name) => (
                <span
                  key={name}
                  className="flex items-center gap-4 whitespace-nowrap px-6 text-heading font-semibold text-fg/85"
                >
                  {name}
                  <span className="h-1.5 w-1.5 rounded-full bg-accent-vivid" />
                </span>
              ))}
            </Marquee>
          </section>

          {/* ================== What makes it different ================== *
              On ink, because the constellation needs a night sky to read
              against. Headings only — the star is the argument. */}
          <section id="product" className="bg-[#0d0d12] pb-14 pt-24 lg:pb-20 lg:pt-32">
            <div className="mx-auto max-w-[1180px] px-5 sm:px-8">
              <div className="mx-auto max-w-3xl text-center">
                <p className="eyebrow mb-4 !text-white/50" data-reveal>
                  What makes it different
                </p>
                <h2
                  className="text-balance font-display text-[clamp(2rem,4.4vw,3.4rem)] font-semibold leading-[1.04] tracking-[-0.035em] text-white"
                  data-reveal
                  style={{ ["--d" as string]: "80ms" }}
                >
                  Most learning platforms hand you a catalogue.{" "}
                  <span className="text-brand">This one hands you an answer.</span>
                </h2>
              </div>

              <div className="mt-12 lg:mt-4" data-reveal="scale" style={{ ["--d" as string]: "160ms" }}>
                <StarDiagram points={STAR} />
              </div>
            </div>
          </section>

          {/* ====================== The measured gap ===================== *
              One sentence, centred, on the brand. The closing phrase drifts
              sideways for ever, so the section states the idea and performs
              it at the same time. */}
          {/* The blue is pinned rather than tokenised: --brand brightens in dark
              mode, which would leave white type on pale blue at 2.69:1. This is
              a fixed brand surface in either theme, like the ink section. */}
          <section className="overflow-hidden bg-[#1d4fd8] pb-20 pt-24 lg:pb-24 lg:pt-32">
            <div className="mx-auto max-w-[1180px] px-5 text-center sm:px-8">
              <p className="eyebrow mb-6 !text-white/55" data-reveal>
                What a learner actually sees
              </p>
              <p
                className="font-display text-[clamp(2rem,4.8vw,3.6rem)] font-semibold leading-[1.06] tracking-[-0.035em] text-white"
                data-reveal
                style={{ ["--d" as string]: "80ms" }}
              >
                A measured gap, and
              </p>
            </div>

            {/* Full-bleed, so the phrase runs off both edges and the loop has
                no visible seam. */}
            <div className="mt-5" data-reveal style={{ ["--d" as string]: "180ms" }}>
              <Marquee duration={30}>
                {[0, 1, 2].map((n) => (
                  <span key={n} className="flex items-baseline whitespace-nowrap">
                    <span className="px-7 font-display text-[clamp(2.2rem,5.4vw,4.2rem)] font-semibold leading-[1.15] tracking-[-0.035em] text-white">
                      {RIBBON}
                    </span>
                    {/* The alternate is drawn as an outline — the phrase said
                        once solidly and once in air. */}
                    <span
                      className="px-7 font-display text-[clamp(2.2rem,5.4vw,4.2rem)] font-semibold leading-[1.15] tracking-[-0.035em]"
                      style={{
                        color: "transparent",
                        WebkitTextStroke: "1.5px rgb(255 255 255 / 0.5)",
                      }}
                    >
                      {RIBBON}
                    </span>
                    <span
                      aria-hidden
                      className="h-2.5 w-2.5 shrink-0 self-center rounded-full bg-highlight"
                    />
                  </span>
                ))}
              </Marquee>
            </div>
          </section>

          {/* ========================= How it works ====================== *
              The five steps as a staircase rather than a rule, on a warm
              ground so the section is its own place on the page. */}
          <section id="how" className="bg-highlight-soft pb-16 pt-24 lg:pb-20 lg:pt-32">
            <div className="mx-auto max-w-[1180px] px-5 sm:px-8">
              <div className="max-w-3xl">
                <p className="eyebrow mb-4" data-reveal>
                  How it works
                </p>
                <h2
                  className="text-balance font-display text-[clamp(2rem,4.4vw,3.4rem)] font-semibold leading-[1.04] tracking-[-0.035em]"
                  data-reveal
                  style={{ ["--d" as string]: "80ms" }}
                >
                  Five steps from &ldquo;I should develop this&rdquo; to a plan someone will finish.
                </h2>
              </div>

              <Staircase steps={STEPS} />
            </div>
          </section>

          {/* ============================= CTA =========================== */}
          <section className="mx-auto max-w-[1180px] px-5 py-28 text-center sm:px-8">
            <h2
              className="mx-auto max-w-[20ch] text-balance font-display text-[clamp(2.1rem,5vw,3.8rem)] font-semibold leading-[1.02] tracking-[-0.04em]"
              data-reveal
            >
              Learn better. Grow faster.{" "}
              <span className="marker" style={{ ["--d" as string]: "0ms" }}>
                Build what matters.
              </span>
            </h2>
            <div
              className="mt-10 flex flex-wrap items-center justify-center gap-3"
              data-reveal
              style={{ ["--d" as string]: "140ms" }}
            >
              <Link
                href="/login"
                className="group inline-flex h-14 items-center gap-2.5 rounded-pill bg-brand px-8 text-body font-semibold text-onbrand shadow-[0_10px_30px_-10px_var(--brand)] transition-[transform,box-shadow] hover:-translate-y-0.5 hover:shadow-[0_16px_40px_-12px_var(--brand)]"
              >
                Sign in
                <ArrowRight size={17} className="transition-transform group-hover:translate-x-1" />
              </Link>
              <Link
                href="/login"
                className="inline-flex h-14 items-center gap-2 rounded-pill bg-surface px-8 text-body font-semibold shadow-[var(--shadow-sm),inset_0_0_0_1px_var(--rule-firm)] transition-transform hover:-translate-y-0.5"
              >
                Use a demo account
              </Link>
            </div>
          </section>

          <footer className="border-t border-rule">
            <div className="mx-auto max-w-[1180px] px-5 py-10 sm:px-8">
              <Wordmark className="text-support text-subtle" tracking="0.26em" weight={400} />
            </div>
          </footer>
        </div>
      </RevealProvider>
    </>
  );
}
