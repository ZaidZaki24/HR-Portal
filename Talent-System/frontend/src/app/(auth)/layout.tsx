import { AuroraBg } from "@/components/shared/aurora-bg";
import { AuthOrbit } from "@/components/shared/auth-orbit";

export default function AuthLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="relative flex min-h-screen flex-col">
      <AuroraBg />
      <AuthOrbit />

      {/* single centred column — no split panel */}
      <main className="flex flex-1 items-center justify-center px-6 py-16">
        <div className="w-full max-w-xl">{children}</div>
      </main>
    </div>
  );
}
