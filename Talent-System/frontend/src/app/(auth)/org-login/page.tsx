"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { Building2, ArrowLeft } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

export default function OrgLoginPage() {
  const router = useRouter();
  return (
    <div className="space-y-6">
      <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-primary/10 text-primary"><Building2 className="h-6 w-6" /></div>
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Organization sign in</h1>
        <p className="mt-1 text-sm text-muted-foreground">Access your organization's dedicated Nucleus workspace.</p>
      </div>
      <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); router.push("/login"); }}>
        <div><Label>Workspace URL</Label>
          <div className="mt-1 flex items-center rounded-lg border border-input bg-card px-3 shadow-xs focus-within:ring-2 focus-within:ring-ring">
            <span className="text-sm text-muted-foreground">moxiv.com/</span>
            <Input className="border-0 shadow-none focus-visible:ring-0" placeholder="northwind" defaultValue="northwind" />
          </div>
        </div>
        <Button type="submit" className="w-full">Continue</Button>
      </form>
      <Link href="/login" className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"><ArrowLeft className="h-3.5 w-3.5" /> Use a different method</Link>
    </div>
  );
}
