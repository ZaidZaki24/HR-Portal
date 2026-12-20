"use client";

/**
 * The link a scheduled candidate is emailed: /interview/begin?ref=<invitation>.
 *
 * The candidate confirms the CNIC their interview was booked under, and the
 * link plus that CNIC start a session. From there it is the same flow as every
 * other candidate: device check, room scan, interview.
 */
import * as React from "react";
import { Suspense } from "react";
import { useSearchParams } from "next/navigation";
import { AlertTriangle, IdCard } from "lucide-react";
import { Card } from "@/components/ui/card";
import { CnicForm } from "@/components/interview/cnic-form";
import { pendingInvite, scrubAddressBar } from "@/lib/api";

export default function BeginPage() {
  return (
    <Suspense>
      <Begin />
    </Suspense>
  );
}

function Begin() {
  const fromUrl = useSearchParams().get("ref");
  // Read once, then taken out of the address bar (and so out of the browser's
  // history); kept for this tab so a reload still works.
  const [ref] = React.useState(() => fromUrl || pendingInvite.get());
  const [fatal, setFatal] = React.useState(ref ? "" : "This link is missing its invitation code.");
  React.useEffect(() => {
    if (fromUrl) pendingInvite.set(fromUrl);
    scrubAddressBar();
  }, [fromUrl]);

  return (
    <div className="flex flex-1 items-center justify-center px-6 py-10">
      {fatal ? (
        <Card className="max-w-md p-8 text-center">
          <AlertTriangle className="mx-auto h-9 w-9 text-[hsl(var(--warning))]" />
          <h1 className="mt-4 text-lg font-semibold">This link doesn&apos;t work</h1>
          <p className="mt-2 text-sm text-muted-foreground">{fatal}</p>
        </Card>
      ) : (
        <Card className="w-full max-w-md p-6 shadow-lg">
          <div className="flex items-center gap-2">
            <IdCard className="h-5 w-5 text-brand" />
            <h1 className="text-lg font-semibold">Confirm it&apos;s you</h1>
          </div>
          <p className="mt-1 mb-6 text-sm text-muted-foreground">
            Enter the CNIC you applied with to open your interview.
          </p>
          <CnicForm inviteRef={ref} onFatal={setFatal} autoFocus />
        </Card>
      )}
    </div>
  );
}
