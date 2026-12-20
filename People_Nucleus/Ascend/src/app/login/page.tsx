import { Suspense } from "react";
import Link from "next/link";
import { LoginForm } from "@/components/LoginForm";
import { LearningGlobe } from "@/components/landing/LearningGlobe";
import { Wordmark } from "@/components/landing/Wordmark";
import { Skeleton } from "@/components/ui";

export const metadata = { title: "Sign in" };

export default function LoginPage() {
  return (
    <div className="flex min-h-screen flex-col bg-canvas lg:flex-row">
      {/* --------------------------- Form side --------------------- */}
      <div className="flex flex-1 flex-col justify-center px-6 py-12 sm:px-12 lg:px-16">
        <div className="mx-auto w-full max-w-sm">
          <Link href="/" aria-label="Ascend — home" className="inline-block">
            <Wordmark className="text-[1.05rem]" tracking="0.26em" weight={300} />
          </Link>

          <h1 className="mt-10">Sign in</h1>

          <Suspense fallback={<Skeleton className="mt-8" height={220} />}>
            <LoginForm />
          </Suspense>
        </div>
      </div>

      {/* --------------------------- Brand side -------------------- *
          No copy here. The form already says what to do, and a wall of
          product argument beside a password field competes with it. The
          globe carries the subject instead. */}
      <div className="relative m-4 hidden overflow-hidden rounded-3xl bg-surface shadow-panel lg:flex lg:w-[46%] lg:items-center lg:justify-center">
        <div
          aria-hidden
          className="glow-drift pointer-events-none absolute inset-0"
          style={{
            background:
              "radial-gradient(50% 50% at 68% 28%, var(--brand-soft) 0%, transparent 68%), radial-gradient(45% 45% at 22% 78%, var(--accent-soft) 0%, transparent 68%)",
          }}
        />
        <LearningGlobe className="relative w-[min(78%,560px)]" />
      </div>
    </div>
  );
}
