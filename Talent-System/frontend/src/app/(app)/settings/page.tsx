"use client";

import { Settings as SettingsIcon, CreditCard, Check } from "lucide-react";
import { PageHeader } from "@/components/shared/page-header";
import { SectionCard } from "@/components/shared/section-card";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Progress } from "@/components/ui/progress";

function Row({ title, desc, children }: { title: string; desc: string; children: React.ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-4 border-b border-border py-4 last:border-0">
      <div><p className="text-sm font-medium">{title}</p><p className="text-xs text-muted-foreground">{desc}</p></div>
      {children}
    </div>
  );
}

export default function SettingsPage() {
  return (
    <div className="space-y-6">
      <PageHeader
        title="Settings"
        description="Organization-wide configuration, policies, security and billing."
        breadcrumbs={[{ label: "Home", href: "/dashboard" }, { label: "Settings" }]}
        icon={<SettingsIcon className="h-5 w-5" />}
      />

      <Tabs defaultValue="general">
        <TabsList className="w-full justify-start overflow-x-auto">
          <TabsTrigger value="general">General</TabsTrigger>
          <TabsTrigger value="security">Security</TabsTrigger>
          <TabsTrigger value="privacy">Privacy</TabsTrigger>
          <TabsTrigger value="policies">Interview Policies</TabsTrigger>
          <TabsTrigger value="notifications">Notifications</TabsTrigger>
          <TabsTrigger value="billing">Billing</TabsTrigger>
        </TabsList>

        <TabsContent value="general">
          <SectionCard title="General">
            <div className="space-y-1">
              <div className="grid gap-4 border-b border-border pb-4 sm:grid-cols-2">
                <div><Label>Organization name</Label><Input className="mt-1" defaultValue="JazzWorld" /></div>
                <div><Label>Support email</Label><Input className="mt-1" defaultValue="talent@northwind.com" /></div>
                <div><Label>Timezone</Label><Select defaultValue="gmt"><SelectTrigger className="mt-1"><SelectValue /></SelectTrigger><SelectContent><SelectItem value="gmt">GMT (London)</SelectItem><SelectItem value="est">EST (New York)</SelectItem><SelectItem value="pst">PST (San Francisco)</SelectItem></SelectContent></Select></div>
                <div><Label>Default language</Label><Select defaultValue="en"><SelectTrigger className="mt-1"><SelectValue /></SelectTrigger><SelectContent><SelectItem value="en">English</SelectItem><SelectItem value="de">German</SelectItem><SelectItem value="fr">French</SelectItem><SelectItem value="es">Spanish</SelectItem></SelectContent></Select></div>
              </div>
              <Row title="Interview languages" desc="Languages available to candidates"><Badge variant="muted">6 enabled</Badge></Row>
            </div>
          </SectionCard>
        </TabsContent>

        <TabsContent value="security">
          <SectionCard title="Security">
            <div className="space-y-1">
              <Row title="Two-factor authentication" desc="Require 2FA for all members"><Switch defaultChecked /></Row>
              <Row title="Enforce SSO" desc="Members must sign in via SAML SSO"><Switch defaultChecked /></Row>
              <Row title="Session timeout" desc="Auto sign-out after inactivity"><Select defaultValue="30"><SelectTrigger className="w-32"><SelectValue /></SelectTrigger><SelectContent><SelectItem value="15">15 min</SelectItem><SelectItem value="30">30 min</SelectItem><SelectItem value="60">60 min</SelectItem></SelectContent></Select></Row>
              <Row title="IP allowlist" desc="Restrict access to specific IP ranges"><Switch /></Row>
            </div>
          </SectionCard>
        </TabsContent>

        <TabsContent value="privacy">
          <SectionCard title="Privacy & Data Retention">
            <div className="space-y-1">
              <Row title="Data residency" desc="Region where candidate data is stored"><Select defaultValue="eu"><SelectTrigger className="w-40"><SelectValue /></SelectTrigger><SelectContent><SelectItem value="eu">EU (Frankfurt)</SelectItem><SelectItem value="us">US (Virginia)</SelectItem><SelectItem value="apac">APAC (Singapore)</SelectItem></SelectContent></Select></Row>
              <Row title="Candidate data retention" desc="Auto-delete after this period"><Select defaultValue="24"><SelectTrigger className="w-40"><SelectValue /></SelectTrigger><SelectContent><SelectItem value="12">12 months</SelectItem><SelectItem value="24">24 months</SelectItem><SelectItem value="36">36 months</SelectItem></SelectContent></Select></Row>
              <Row title="Consent forms" desc="Require explicit consent before interview"><Switch defaultChecked /></Row>
              <Row title="Privacy notice" desc="Show privacy notice to candidates"><Switch defaultChecked /></Row>
            </div>
          </SectionCard>
        </TabsContent>

        <TabsContent value="policies">
          <SectionCard title="Interview Policies">
            <div className="space-y-1">
              <Row title="Default time limit" desc="Maximum interview duration"><Select defaultValue="45"><SelectTrigger className="w-32"><SelectValue /></SelectTrigger><SelectContent><SelectItem value="30">30 min</SelectItem><SelectItem value="45">45 min</SelectItem><SelectItem value="60">60 min</SelectItem></SelectContent></Select></Row>
              <Row title="Identity verification" desc="Require ID + face verification"><Switch defaultChecked /></Row>
              <Row title="Integrity monitoring" desc="Enable anti-cheating suite by default"><Switch defaultChecked /></Row>
              <Row title="Auto-disqualify" desc="Never auto-disqualify — flag for review only"><Badge variant="muted">Flag only</Badge></Row>
              <Row title="Full-screen enforcement" desc="Require full-screen mode where supported"><Switch defaultChecked /></Row>
            </div>
          </SectionCard>
        </TabsContent>

        <TabsContent value="notifications">
          <SectionCard title="Notifications">
            <div className="space-y-1">
              {[["Interview completed", "Notify recruiter when a session finishes"], ["Integrity flags", "Alert on high-severity integrity events"], ["Offer accepted", "Notify when a candidate accepts"], ["Daily digest", "Summary of hiring activity each morning"]].map(([t, d]) => (
                <Row key={t} title={t} desc={d}><div className="flex items-center gap-4"><span className="text-xs text-muted-foreground">Email</span><Switch defaultChecked /><span className="text-xs text-muted-foreground">Slack</span><Switch defaultChecked /></div></Row>
              ))}
            </div>
          </SectionCard>
        </TabsContent>

        <TabsContent value="billing" className="space-y-6">
          <SectionCard title="Subscription">
            <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
              <div className="flex items-center gap-3">
                <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-gradient-to-br from-primary to-[hsl(316_74%_36%)] text-primary-foreground"><CreditCard className="h-5 w-5" /></div>
                <div><p className="font-semibold">Enterprise Plan</p><p className="text-sm text-muted-foreground">Unlimited jobs · 51 of 100 seats · Annual</p></div>
              </div>
              <div className="flex items-center gap-2"><Badge variant="success">Active</Badge><Button variant="outline">Manage plan</Button></div>
            </div>
            <div className="mt-5">
              <div className="mb-1 flex justify-between text-sm"><span className="text-muted-foreground">Seats used</span><span className="tabular font-medium">51 / 100</span></div>
              <Progress value={51} className="h-2" />
            </div>
          </SectionCard>
          <div className="grid gap-4 sm:grid-cols-3">
            {[["Starter", "$0", ["5 jobs", "AI interviews", "Basic analytics"]], ["Business", "$1,200/mo", ["Unlimited jobs", "Integrity suite", "Automation"]], ["Enterprise", "Custom", ["SSO & audit", "White-label", "Dedicated support"]]].map(([name, price, feats], i) => (
              <Card key={name as string} className={i === 2 ? "border-primary p-5 ring-1 ring-primary" : "p-5"}>
                <div className="flex items-center justify-between"><p className="font-semibold">{name}</p>{i === 2 && <Badge>Current</Badge>}</div>
                <p className="mt-2 text-2xl font-semibold">{price}</p>
                <ul className="mt-4 space-y-2">{(feats as string[]).map((f) => <li key={f} className="flex items-center gap-2 text-sm text-muted-foreground"><Check className="h-4 w-4 text-success" />{f}</li>)}</ul>
              </Card>
            ))}
          </div>
        </TabsContent>
      </Tabs>

      <div className="flex justify-end"><Button>Save changes</Button></div>
    </div>
  );
}
