"use client";

import * as React from "react";
import { useRouter } from "next/navigation";

// Sign-up is CNIC-only now — both staff and candidates use the unified login.
export default function SignupPage() {
  const router = useRouter();
  React.useEffect(() => { router.replace("/login"); }, [router]);
  return (
    <div className="py-10 text-center text-sm text-muted-foreground">Redirecting to sign in…</div>
  );
}
