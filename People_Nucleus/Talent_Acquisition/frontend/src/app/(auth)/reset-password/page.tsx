"use client";

import { useRouter } from "next/navigation";
import { LockKeyhole } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

export default function ResetPasswordPage() {
  const router = useRouter();
  return (
    <div className="space-y-6">
      <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-primary/10 text-primary"><LockKeyhole className="h-6 w-6" /></div>
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Choose a new password</h1>
        <p className="mt-1 text-sm text-muted-foreground">Your new password must be at least 12 characters.</p>
      </div>
      <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); router.push("/login"); }}>
        <div><Label>New password</Label><Input type="password" className="mt-1" placeholder="••••••••••••" /></div>
        <div><Label>Confirm password</Label><Input type="password" className="mt-1" placeholder="••••••••••••" /></div>
        <Button type="submit" className="w-full">Update password</Button>
      </form>
    </div>
  );
}
