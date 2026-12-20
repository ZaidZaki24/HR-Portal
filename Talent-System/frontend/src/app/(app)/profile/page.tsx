"use client";

import { User, Mail, Shield } from "lucide-react";
import { PageHeader } from "@/components/shared/page-header";
import { SectionCard } from "@/components/shared/section-card";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Switch } from "@/components/ui/switch";
import { ThemeToggle } from "@/components/layout/theme-toggle";
import { currentUser } from "@/lib/data/recruiters";
import { initials } from "@/lib/utils";

export default function ProfilePage() {
  return (
    <div className="space-y-6">
      <PageHeader
        title="Profile"
        description="Manage your personal account, preferences and security."
        breadcrumbs={[{ label: "Home", href: "/dashboard" }, { label: "Profile" }]}
        icon={<User className="h-5 w-5" />}
      />

      <div className="grid gap-6 lg:grid-cols-3">
        <Card>
          <SectionCard title="">
            <div className="flex flex-col items-center gap-3 py-4 text-center">
              <Avatar className="h-24 w-24 border border-border"><AvatarImage src={currentUser.avatar} /><AvatarFallback className="text-2xl">{initials(currentUser.name)}</AvatarFallback></Avatar>
              <div><p className="text-lg font-semibold">{currentUser.name}</p><p className="text-sm text-muted-foreground">{currentUser.role}</p></div>
              <Badge variant="muted">{currentUser.department}</Badge>
              <Button variant="outline" size="sm" className="mt-2">Change photo</Button>
            </div>
          </SectionCard>
        </Card>

        <div className="space-y-6 lg:col-span-2">
          <SectionCard title="Personal Information">
            <div className="grid gap-4 sm:grid-cols-2">
              <div><Label>Full name</Label><Input className="mt-1" defaultValue={currentUser.name} /></div>
              <div><Label>Email</Label><Input className="mt-1" defaultValue={currentUser.email} /></div>
              <div><Label>Role</Label><Input className="mt-1" defaultValue={currentUser.role} /></div>
              <div><Label>Department</Label><Input className="mt-1" defaultValue={currentUser.department} /></div>
            </div>
          </SectionCard>

          <SectionCard title="Preferences">
            <div className="space-y-1">
              <div className="flex items-center justify-between border-b border-border py-3"><div><p className="text-sm font-medium">Theme</p><p className="text-xs text-muted-foreground">Light or dark appearance</p></div><ThemeToggle /></div>
              <div className="flex items-center justify-between border-b border-border py-3"><div><p className="text-sm font-medium">Email notifications</p><p className="text-xs text-muted-foreground">Interview & pipeline updates</p></div><Switch defaultChecked /></div>
              <div className="flex items-center justify-between py-3"><div><p className="text-sm font-medium">Keyboard shortcuts</p><p className="text-xs text-muted-foreground">Enable ⌘K and quick actions</p></div><Switch defaultChecked /></div>
            </div>
          </SectionCard>

          <SectionCard title="Security" actions={<Shield className="h-4 w-4 text-muted-foreground" />}>
            <div className="space-y-3">
              <Button variant="outline" className="w-full justify-start"><Mail className="h-4 w-4" /> Change password</Button>
              <Button variant="outline" className="w-full justify-start"><Shield className="h-4 w-4" /> Configure two-factor authentication</Button>
            </div>
          </SectionCard>

          <div className="flex justify-end"><Button>Save changes</Button></div>
        </div>
      </div>
    </div>
  );
}
