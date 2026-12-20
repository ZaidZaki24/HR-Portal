"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { KeyRound, ArrowLeft } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

export default function SsoPage() {
  const router = useRouter();
  return (
    <div className="space-y-6">
      <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-secondary/10 text-secondary"><KeyRound className="h-6 w-6" /></div>
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Single Sign-On</h1>
        <p className="mt-1 text-sm text-muted-foreground">Enter your organization's domain to continue with SSO.</p>
      </div>
      <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); router.push("/2fa"); }}>
        <div><Label>Company domain</Label>
          <div className="mt-1 flex items-center rounded-lg border border-input bg-card pr-3 shadow-xs focus-within:ring-2 focus-within:ring-ring">
            <Input className="border-0 shadow-none focus-visible:ring-0" placeholder="northwind" defaultValue="northwind" />
            <span className="text-sm text-muted-foreground">.moxiv.com</span>
          </div>
        </div>
        <Button type="submit" className="w-full">Continue with SSO</Button>
      </form>
      <Link href="/login" className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"><ArrowLeft className="h-3.5 w-3.5" /> Back to sign in</Link>
    </div>
  );
}
