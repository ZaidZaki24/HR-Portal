"use client";

/**
 * Profile: who is signed in, from the real session. (It used to show a
 * made-up demo recruiter with Save and Change-password buttons that did
 * nothing. Nucleus signs people in with a one-time email code, so there is no
 * password to change, and name and role come from the company directory.)
 */
import * as React from "react";
import { User, Mail, Shield, KeyRound } from "lucide-react";
import { PageHeader } from "@/components/shared/page-header";
import { SectionCard } from "@/components/shared/section-card";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { ThemeToggle } from "@/components/layout/theme-toggle";
import { getSession, type Session } from "@/lib/api";
import { roleLabel } from "@/config/nav";
import { initials } from "@/lib/utils";

export default function ProfilePage() {
  const [me, setMe] = React.useState<Session | null>(null);
  React.useEffect(() => { setMe(getSession()); }, []);
  const name = me?.name || me?.email || "Signed-in user";
  const expires = me?.expires_at ? new Date(me.expires_at * 1000) : null;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Profile"
        description="Who you're signed in as, and how sign-in works."
        breadcrumbs={[{ label: "Home", href: "/dashboard" }, { label: "Profile" }]}
        icon={<User className="h-5 w-5" />}
      />

      <div className="grid gap-6 lg:grid-cols-3">
        <Card>
          <SectionCard title="">
            <div className="flex flex-col items-center gap-3 py-4 text-center">
              <Avatar className="h-24 w-24 border border-border"><AvatarFallback className="text-2xl">{initials(name)}</AvatarFallback></Avatar>
              <div>
                <p className="text-lg font-semibold">{name}</p>
                {me?.email && <p className="text-sm text-muted-foreground">{me.email}</p>}
              </div>
              <Badge variant="muted">{roleLabel(me?.role)}</Badge>
            </div>
          </SectionCard>
        </Card>

        <div className="space-y-6 lg:col-span-2">
          <SectionCard title="Your account" description="Name and role come from your company account, so they can't be edited here.">
            <dl className="grid gap-4 sm:grid-cols-2">
              <div><dt className="text-xs text-muted-foreground">Name</dt><dd className="mt-0.5 text-sm font-medium">{me?.name || "Not set"}</dd></div>
              <div><dt className="text-xs text-muted-foreground">Work email</dt><dd className="mt-0.5 break-all text-sm font-medium">{me?.email || "Not set"}</dd></div>
              <div><dt className="text-xs text-muted-foreground">Role in Nucleus</dt><dd className="mt-0.5 text-sm font-medium">{roleLabel(me?.role)}</dd></div>
              <div><dt className="text-xs text-muted-foreground">This session ends</dt><dd className="mt-0.5 text-sm font-medium">{expires ? expires.toLocaleString() : "After 8 hours"}</dd></div>
            </dl>
            <p className="mt-4 text-sm text-muted-foreground">
              Wrong name or role? Ask an admin: they manage who has HR and Admin access in the Admin Console.
            </p>
          </SectionCard>

          <SectionCard title="Signing in">
            <ul className="space-y-3 text-sm">
              <li className="flex gap-3"><Mail className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" aria-hidden />
                You sign in with your work email and a one-time code sent to it. There is no password to remember or change.</li>
              <li className="flex gap-3"><KeyRound className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" aria-hidden />
                Each code works once and expires after a few minutes.</li>
              <li className="flex gap-3"><Shield className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" aria-hidden />
                Never share a code. Nucleus staff will never ask you for one.</li>
            </ul>
          </SectionCard>

          <SectionCard title="Appearance">
            <div className="flex items-center justify-between gap-4">
              <p className="text-sm text-muted-foreground">Light or dark theme, for this browser.</p>
              <ThemeToggle />
            </div>
          </SectionCard>
        </div>
      </div>
    </div>
  );
}
