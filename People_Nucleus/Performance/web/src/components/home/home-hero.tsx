import Image from "next/image";

import { WeightDonut } from "@/components/visuals/weight-donut";
import { SHOW_HELP_TEXT } from "@/lib/copy";

import { HeroField } from "./hero-field";

/**
 * The home page's brand band (A-77, A-82): the logo's gradient with a living
 * field of linked points on the far side, the page title, a few figures the
 * page has already fetched and how much of the 100% is taken. Text sits on
 * the still part of the band; the figures are final values, never counted
 * up (perf-ui-design).
 */
export function HomeHero({
  eyebrow,
  title,
  description,
  figures,
  weights,
}: {
  eyebrow?: string;
  title: string;
  description: string;
  figures: { label: string; value: string; detail?: string }[];
  weights?: { allocated_percent: string; drafted_percent: string };
}) {
  return (
    <header
      data-tour="home-hero"
      className="relative mb-8 overflow-hidden rounded-2xl text-white shadow-[var(--shadow-brand)]"
    >
      <div
        aria-hidden
        className="absolute inset-0"
        style={{ backgroundImage: "var(--brand-gradient)" }}
      />
      <HeroField />
      <div
        aria-hidden
        className="absolute inset-0"
        style={{
          background:
            "radial-gradient(820px 280px at 8% -14%, rgb(255 255 255 / 0.2), transparent 62%), radial-gradient(520px 360px at 100% 120%, rgb(40 0 40 / 0.55), transparent 70%)",
        }}
      />
      <div
        aria-hidden
        className="absolute -right-10 -bottom-16 hidden aspect-square w-[22rem] opacity-[0.12] md:block"
      >
        <Image
          src="/brand/jw-script.png"
          alt=""
          fill
          sizes="352px"
          className="object-contain"
        />
      </div>
      {/* Phone: the title, then a small ring with the figures listed beside
          it, so the list and "Add a KPI" are on the first screen. Wider: the
          figures in a row and the full ring on the right. */}
      <div className="relative grid grid-cols-[auto_minmax(0,1fr)] items-center gap-x-4 gap-y-5 px-5 py-6 sm:grid-cols-[minmax(0,1fr)_auto] sm:px-9 sm:py-9 md:gap-x-8 md:gap-y-7">
        <div className="col-span-2 min-w-0 md:col-span-1">
          {eyebrow ? (
            <p className="mb-3 inline-flex items-center gap-2 rounded-full bg-black/20 px-3 py-1 text-xs font-bold tracking-wide ring-1 ring-white/20 backdrop-blur">
              <span
                aria-hidden
                className="size-1.5 rounded-full bg-white shadow-[0_0_10px_2px_rgb(255_255_255/0.7)]"
              />
              {eyebrow}
            </p>
          ) : null}
          <h1 className="text-[2rem] leading-[1.02] font-extrabold tracking-[-0.045em] sm:text-5xl">
            {title}
          </h1>
          {SHOW_HELP_TEXT ? (
            <p className="mt-2 max-w-xl text-sm font-semibold text-white/90">
              {description}
            </p>
          ) : null}
        </div>
        {figures.length > 0 ? (
          <dl className="col-start-2 row-start-2 flex min-w-0 flex-col gap-2.5 sm:col-start-1 sm:flex-row sm:flex-wrap sm:gap-x-10 sm:gap-y-4 md:row-start-2">
            {figures.map((figure) => (
              <div
                key={figure.label}
                className="flex min-w-0 items-baseline gap-2 border-l border-white/25 pl-2.5 sm:flex-col sm:items-start sm:gap-0 sm:pl-3"
              >
                <dt className="order-2 text-xs font-semibold text-white/90">
                  {figure.label}
                </dt>
                <dd className="order-1 text-xl leading-none font-extrabold tracking-[-0.04em] tabular-nums sm:text-3xl">
                  {figure.value}
                </dd>
                {figure.detail ? (
                  <dd className="order-3 mt-0.5 text-xs text-white/90">
                    {figure.detail}
                  </dd>
                ) : null}
              </div>
            ))}
          </dl>
        ) : null}
        {weights ? (
          <div className="col-start-1 row-start-2 shrink-0 self-center sm:col-start-2 md:row-span-2 md:row-start-1">
            {/* Two sizes, drawn at size rather than scaled, so the digits and
                the caption stay readable on a phone. */}
            <div className="relative grid w-max place-items-center rounded-full bg-black/25 p-2 ring-1 ring-white/15 sm:hidden">
              <WeightDonut
                allocated={weights.allocated_percent}
                drafted={weights.drafted_percent}
                size={96}
                tone="brand"
                compact
              />
            </div>
            <div className="relative hidden w-max place-items-center rounded-full bg-black/25 p-3 ring-1 ring-white/15 backdrop-blur-md sm:grid">
              <WeightDonut
                allocated={weights.allocated_percent}
                drafted={weights.drafted_percent}
                size={156}
                tone="brand"
              />
            </div>
          </div>
        ) : null}
      </div>
    </header>
  );
}
