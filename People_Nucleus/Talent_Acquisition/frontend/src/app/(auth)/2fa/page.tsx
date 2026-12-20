"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { ShieldCheck, ArrowLeft } from "lucide-react";
import { Button } from "@/components/ui/button";
import { OtpInput } from "@/components/shared/otp-input";

export default function TwoFactorPage() {
  const router = useRouter();
  return (
    <div className="space-y-6 text-center">
      <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-xl bg-success/10 text-success"><ShieldCheck className="h-6 w-6" /></div>
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Two-factor authentication</h1>
        <p className="mt-1 text-sm text-muted-foreground">Enter the code from your authenticator app.</p>
      </div>
      <OtpInput onComplete={() => setTimeout(() => router.push("/dashboard"), 400)} />
      <Button className="w-full" onClick={() => router.push("/dashboard")}>Verify & sign in</Button>
      <p className="text-sm text-muted-foreground">Lost your device? <button className="font-medium text-primary hover:underline">Use a backup code</button></p>
      <Link href="/login" className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"><ArrowLeft className="h-3.5 w-3.5" /> Back to sign in</Link>
    </div>
  );
}
