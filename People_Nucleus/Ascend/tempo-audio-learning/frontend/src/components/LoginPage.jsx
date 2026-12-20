import React, { useState } from 'react';
import { ArrowRight, Loader2 } from 'lucide-react';
import { useAudio } from '../context/AudioContext';
import { AmbientBackdrop } from './AmbientBackdrop';
import { PersonaSelect } from './PersonaSelect';
import { TempoLogo } from './TempoLogo';

// Sign-in screen: brand on the left, a compact card on the right.
// Demo personas stand in for single sign-on until the pilot.
export const LoginPage = () => {
  const { mockProfiles, signIn } = useAudio();
  const [personaId, setPersonaId] = useState(3);
  const [remember, setRemember] = useState(true);
  const [isSigningIn, setIsSigningIn] = useState(false);

  const persona = mockProfiles.find((p) => p.id === personaId) || mockProfiles[0];

  const handleSubmit = (e) => {
    e.preventDefault();
    if (!persona || isSigningIn) return;
    setIsSigningIn(true);
    // A short beat so the transition reads as a sign-in, not a page swap.
    window.setTimeout(() => signIn(persona.id, remember), 650);
  };

  return (
    <div className="theme-dark relative isolate h-dvh w-screen overflow-y-auto overflow-x-hidden bg-ground text-fg">
      <AmbientBackdrop variant="login" />

      <div className="min-h-full flex flex-col px-6 sm:px-12 lg:px-20">
        <header className="h-20 shrink-0 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <TempoLogo size={34} />
            <span className="eyebrow text-fg-muted">Tempo</span>
          </div>
          <span className="eyebrow hidden sm:inline">Jazzworld</span>
        </header>

        <main className="flex-1 grid lg:grid-cols-[minmax(0,1fr)_400px] items-center gap-12 lg:gap-20 py-8">
          {/* Brand */}
          <section className="rise" style={{ '--i': 0 }}>
            <p className="eyebrow">Audio learning · Jazzworld</p>
            <h1 className="mt-5 text-glow font-semibold tracking-[-0.05em] leading-[0.88] text-[clamp(84px,11vw,184px)] text-fg">
              Tempo
            </h1>
            <p className="mt-6 text-[clamp(24px,2.4vw,36px)] font-medium tracking-tight">
              Press play. <span className="text-accent">Level up.</span>
            </p>
            <p className="mt-4 max-w-md text-base text-fg-muted leading-relaxed">
              Screen-free lessons picked by Jazz leaders, credited only when you really listen.
            </p>
          </section>

          {/* Sign in */}
          <form
            onSubmit={handleSubmit}
            className="rise glass relative w-full max-w-[400px] justify-self-center lg:justify-self-end rounded-2xl p-7"
            style={{ '--i': 2 }}
            aria-labelledby="signin-title"
          >
            {/* Light sweep, clipped to the card (the form itself must not clip the persona list) */}
            <div className="glass-sheen absolute inset-0 rounded-2xl overflow-hidden pointer-events-none" aria-hidden="true" />

            <p className="eyebrow">Sign in</p>
            <h2 id="signin-title" className="mt-2 text-2xl font-semibold tracking-tight">Welcome back</h2>

            <div className="mt-7 space-y-2">
              <label htmlFor="persona" className="text-sm text-fg-muted">Continue as</label>
              <PersonaSelect id="persona" personas={mockProfiles} value={persona?.id} onChange={setPersonaId} />
            </div>

            <label className="mt-5 flex items-center gap-2.5 text-sm text-fg-muted cursor-pointer select-none w-fit">
              <input
                type="checkbox"
                checked={remember}
                onChange={(e) => setRemember(e.target.checked)}
                className="w-4 h-4 rounded accent-[var(--color-accent)] cursor-pointer"
              />
              Keep me signed in
            </label>

            <button
              type="submit"
              disabled={isSigningIn}
              className="press glow-accent mt-7 w-full h-12 rounded-xl bg-accent hover:bg-accent-press text-on-accent text-[15px] font-semibold flex items-center justify-center gap-2 cursor-pointer disabled:cursor-wait"
            >
              {isSigningIn ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  Signing in…
                </>
              ) : (
                <>
                  Sign in
                  <ArrowRight className="w-4 h-4" />
                </>
              )}
            </button>
          </form>
        </main>

        <footer className="h-16 shrink-0 flex items-center">
          <p className="eyebrow text-[10px]">Demo environment · Single sign-on arrives with the pilot</p>
        </footer>
      </div>
    </div>
  );
};
