"use client";

import { useRouter } from "next/navigation";
import { UserPlus, Check } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";

export default function InvitePage() {
  const router = useRouter();
  return (
    <div className="space-y-6">
      <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-secondary/10 text-secondary"><UserPlus className="h-6 w-6" /></div>
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">You've been invited</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          <span className="font-medium text-foreground">Priya Raman</span> invited you to join <span className="font-medium text-foreground">Northwind Global</span> on Nucleus.
        </p>
      </div>
      <div className="rounded-lg border border-border bg-muted/40 p-3 text-sm">
        <div className="flex items-center justify-between"><span className="text-muted-foreground">Role</span><Badge variant="muted">Technical Recruiter</Badge></div>
        <div className="mt-2 flex items-center justify-between"><span className="text-muted-foreground">Department</span><span className="font-medium">Engineering</span></div>
      </div>
      <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); router.push("/dashboard"); }}>
        <div><Label>Full name</Label><Input className="mt-1" placeholder="Your name" /></div>
        <div><Label>Create password</Label><Input type="password" className="mt-1" placeholder="••••••••••••" /></div>
        <Button type="submit" className="w-full"><Check className="h-4 w-4" /> Accept invitation</Button>
      </form>
    </div>
  );
}
