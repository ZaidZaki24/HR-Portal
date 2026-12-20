"use client";

/**
 * The link sent to a candidate who was added with a CV: /interview/start?t=<code>.
 *
 * The code is the invitation — it opens one interview and nothing else. This
 * page takes it out of the address bar, trades it for the session cookie and
 * hands over to the device check, exactly as if the candidate had uploaded
 * their CV themselves.
 */
import * as React from "react";
import { Suspense } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { AlertTriangle, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { candidateSession, publicApi, scrubAddressBar } from "@/lib/api";

export default function StartPage() {
  return (
    <Suspense>
      <Start />
    </Suspense>
  );
}

function Start() {
  const router = useRouter();
  const [code] = React.useState(useSearchParams().get("t"));
  const [error, setError] = React.useState("");

  React.useEffect(() => {
    scrubAddressBar();
    if (!code) { setError("This link is missing its invitation code."); return; }
    publicApi.begin(code, "")
      .then((s) => {
        // A link always opens the interview directly; only bare CNIC entry asks for a code.
        if ("otp_required" in s) throw new Error("This link can't be used to sign in.");
        candidateSession.set({
          interview_id: s.interview_id,
          role_title: s.role_title,
          candidate_name: s.candidate_name,
          total_questions: s.total_questions,
        });
        router.replace("/interview/check");
      })
      .catch((e: any) => {
        setError(e.status === 401
          ? "This invitation has expired. Ask the hiring team for a new link."
          : e.status === 409
            ? "This interview has already been taken. Ask the hiring team for a new link."
            : e.message);
      });
  }, [code, router]);

  return (
    <div className="flex flex-1 items-center justify-center px-6 py-10">
      {error ? (
        <Card className="max-w-md p-8 text-center">
          <AlertTriangle className="mx-auto h-9 w-9 text-[hsl(var(--warning))]" />
          <h1 className="mt-4 text-lg font-semibold">This link doesn&apos;t work</h1>
          <p className="mt-2 text-sm text-muted-foreground">{error}</p>
          <Button variant="outline" className="mt-5" asChild><Link href="/">Start from the beginning</Link></Button>
        </Card>
      ) : (
        <p className="flex items-center gap-2 text-sm text-muted-foreground">
          <Loader2 className="h-4 w-4 animate-spin" /> Opening your interview…
        </p>
      )}
    </div>
  );
}
