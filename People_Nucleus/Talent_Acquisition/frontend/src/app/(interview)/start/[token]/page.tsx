"use client";
/**
 * Candidate entry point for an interview invite.
 *
 * This is where /start/<invite-token> lands. It redeems the invite for a
 * candidate session, then sends them to the waiting room.
 *
 * Previously invite links pointed at /invite/<token>, which is the STAFF
 * "join this organisation" page — a different flow entirely, with placeholder
 * copy about joining Northwind Global as a Technical Recruiter. Candidates saw
 * that and had nowhere to go. Nothing in the app ever called redeemInvite.
 */
import * as React from "react";
import { useParams, useRouter } from "next/navigation";
import { Video, AlertCircle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { authApi, setSession } from "@/lib/api";

export default function StartInterviewPage() {
  const { token } = useParams<{ token: string }>();
  const router = useRouter();
  const [error, setError] = React.useState("");
  const ranRef = React.useRef(false);

  React.useEffect(() => {
    // Strict mode double-invokes effects in dev; redeeming twice would burn the
    // invite and hand back two sessions.
    if (ranRef.current) return;
    ranRef.current = true;

    (async () => {
      try {
        const r: any = await authApi.redeemInvite(token);
        if (!r?.access_token) throw new Error("no session returned");
        setSession(r.session);
        if (r.branding) sessionStorage.setItem("moxiv_branding", JSON.stringify(r.branding));
        router.replace(`/session/${r.candidate_id}`);
      } catch (e: any) {
        const msg = String(e?.message || "");
        setError(
          msg.includes("400") || msg.includes("401") || msg.includes("403")
            ? "This invitation link is no longer valid. Invitations expire after 7 days — please ask your recruiter for a new one."
            : msg.includes("404")
              ? "We couldn't find this invitation. Please check the link, or ask your recruiter to resend it."
              : "We couldn't open your interview just now. Please check your connection and try again.",
        );
      }
    })();
  }, [token, router]);

  return (
    <div className="flex flex-1 items-center justify-center px-6 py-16">
      <div className="w-full max-w-lg rounded-3xl border border-white/15 bg-white/70 p-10 text-center shadow-2xl backdrop-blur-2xl dark:bg-slate-900/60">
        {error ? (
          <>
            <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-amber-100 text-amber-600 dark:bg-amber-950">
              <AlertCircle className="h-7 w-7" />
            </div>
            <h1 className="mt-6 text-2xl font-semibold tracking-tight">
              We couldn&apos;t open your interview
            </h1>
            <p className="mt-3 text-muted-foreground">{error}</p>
            <Button className="mt-7" onClick={() => window.location.reload()}>
              Try again
            </Button>
          </>
        ) : (
          <>
            <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-gradient-to-br from-primary to-[hsl(316_74%_36%)] text-primary-foreground shadow-lg">
              <Video className="h-7 w-7" />
            </div>
            <h1 className="mt-6 text-2xl font-semibold tracking-tight">
              Opening your interview…
            </h1>
            <p className="mt-2 text-muted-foreground">One moment while we set things up.</p>
            <div className="mx-auto mt-7 h-1 w-40 overflow-hidden rounded-full bg-muted">
              <div className="h-full w-1/3 animate-[loading_1.2s_ease-in-out_infinite] rounded-full bg-primary" />
            </div>
          </>
        )}
      </div>
      <style jsx global>{`
        @keyframes loading {
          0% { transform: translateX(-100%); }
          100% { transform: translateX(400%); }
        }
      `}</style>
    </div>
  );
}
