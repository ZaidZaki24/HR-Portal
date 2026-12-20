"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { MailCheck, ArrowLeft } from "lucide-react";
import { Button } from "@/components/ui/button";
import { OtpInput } from "@/components/shared/otp-input";

export default function OtpPage() {
  const router = useRouter();
  return (
    <div className="space-y-6 text-center">
      <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-xl bg-primary/10 text-primary"><MailCheck className="h-6 w-6" /></div>
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Verify your email</h1>
        <p className="mt-1 text-sm text-muted-foreground">We sent a 6-digit code to your email. Enter it below.</p>
      </div>
      <OtpInput onComplete={() => setTimeout(() => router.push("/onboarding"), 400)} />
      <Button className="w-full" onClick={() => router.push("/onboarding")}>Verify & continue</Button>
      <p className="text-sm text-muted-foreground">Didn't get it? <button className="font-medium text-primary hover:underline">Resend code</button></p>
      <Link href="/login" className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"><ArrowLeft className="h-3.5 w-3.5" /> Back to sign in</Link>
    </div>
  );
}
