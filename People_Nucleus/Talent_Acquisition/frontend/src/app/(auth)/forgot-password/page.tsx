"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { KeyRound, ArrowLeft } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

export default function ForgotPasswordPage() {
  const router = useRouter();
  return (
    <div className="space-y-6">
      <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-primary/10 text-primary"><KeyRound className="h-6 w-6" /></div>
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Reset your password</h1>
        <p className="mt-1 text-sm text-muted-foreground">Enter your email and we'll send you a reset link.</p>
      </div>
      <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); router.push("/reset-password"); }}>
        <div><Label>Work email</Label><Input type="email" className="mt-1" placeholder="you@company.com" /></div>
        <Button type="submit" className="w-full">Send reset link</Button>
      </form>
      <Link href="/login" className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"><ArrowLeft className="h-3.5 w-3.5" /> Back to sign in</Link>
    </div>
  );
}
