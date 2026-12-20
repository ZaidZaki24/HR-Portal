// Animated aurora background — slow drifting gradient orbs + mesh + grain.
// Pure CSS (keyframes live in globals.css) so it works in a Server Component.
export function AuroraBg({ tone = "indigo" }: { tone?: "indigo" | "slate" }) {
  return (
    <div aria-hidden className="pointer-events-none fixed inset-0 -z-10 overflow-hidden">
      {/* base wash */}
      <div
        className={
          tone === "slate"
            ? "absolute inset-0 bg-slate-950 bg-[radial-gradient(1200px_800px_at_15%_-10%,rgba(136,9,57,0.30),transparent_60%),radial-gradient(1000px_700px_at_110%_10%,rgba(90,2,78,0.34),transparent_55%),radial-gradient(900px_900px_at_50%_120%,rgba(210,65,44,0.14),transparent_60%)]"
            : "absolute inset-0 bg-[radial-gradient(1100px_700px_at_10%_-10%,rgba(136,9,57,0.16),transparent_60%),radial-gradient(900px_650px_at_105%_5%,rgba(90,2,78,0.16),transparent_55%),radial-gradient(800px_800px_at_50%_115%,rgba(210,65,44,0.10),transparent_60%)]"
        }
      />
      {/* drifting orbs */}
      <span className="aurora-orb aurora-drift-1 absolute -left-40 -top-32 h-[34rem] w-[34rem] rounded-full bg-jazz-500/30" />
      <span className="aurora-orb aurora-drift-2 absolute -right-32 top-[8%] h-[30rem] w-[30rem] rounded-full bg-jazz-300/25" />
      <span className="aurora-orb aurora-drift-3 absolute bottom-[-14rem] left-[38%] h-[36rem] w-[36rem] rounded-full bg-plum-400/25" />
      {/* grain */}
      <div className="aurora-grain absolute inset-0" />
    </div>
  );
}
