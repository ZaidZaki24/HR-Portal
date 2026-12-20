import { AuthOrbit } from "@/components/shared/auth-orbit";

// Auth is always the one dark, JazzWorld-plum theme — never the light variant.
// `dark` forces the dark design tokens for this subtree regardless of the app
// theme, and the background is the brand plum field (not slate).
export default function AuthLayout({ children }: { children: React.ReactNode }) {
  return (
    <div
      className="dark relative flex min-h-screen flex-col text-white"
      style={{ background: "radial-gradient(130% 120% at 50% 18%, rgba(90,2,78,0.96), rgba(16,2,13,1))" }}
    >
      <div
        aria-hidden
        className="pointer-events-none absolute inset-0"
        style={{
          background:
            "radial-gradient(50% 42% at 82% 6%, rgba(204,52,102,0.15), transparent 70%)," +
            "radial-gradient(48% 40% at 10% 94%, rgba(90,2,78,0.32), transparent 70%)",
        }}
      />
      <AuthOrbit />

      {/* single centred column — no split panel */}
      <main className="relative flex flex-1 items-center justify-center px-6 py-16">
        <div className="w-full max-w-xl">{children}</div>
      </main>
    </div>
  );
}
