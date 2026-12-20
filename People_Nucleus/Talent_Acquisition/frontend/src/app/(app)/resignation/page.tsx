"use client";

/**
 * Employee self-service — Resignation.
 *
 * Replicates the PeopleHub resignation form: the employee confirms their
 * employment details (most prefilled from /me/resignation/profile), answers the
 * notice-period questions, and submits. Everything is client-side and routed to
 * HR via resignationApi.submit(); past submissions are listed below.
 */
import * as React from "react";
import { LogOut, Send, Inbox, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { resignationApi } from "@/lib/api";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Badge, type BadgeProps } from "@/components/ui/badge";

type NoticePeriod = "" | "full" | "partial" | "none";

type FormState = {
  employee_name: string;
  employee_email: string;
  employee_number: string;
  grade: string;
  designation: string;
  company: string;
  division: string;
  department: string;
  sub_department: string;
  location: string;
  line_manager_name: string;
  line_manager_email: string;
  date_of_joining: string;
  notice_period: NoticePeriod;
  notice_period_waiver_days: number | null;
  last_working_day: string;
  retain_official_number: boolean;
  personal_contact_number: string;
  personal_email: string;
  home_address: string;
};

const EMPTY_FORM: FormState = {
  employee_name: "",
  employee_email: "",
  employee_number: "",
  grade: "",
  designation: "",
  company: "",
  division: "",
  department: "",
  sub_department: "",
  location: "",
  line_manager_name: "",
  line_manager_email: "",
  date_of_joining: "",
  notice_period: "",
  notice_period_waiver_days: null,
  last_working_day: "",
  retain_official_number: true,
  personal_contact_number: "",
  personal_email: "",
  home_address: "",
};

// Order and labels mirror the PeopleHub two-column detail panel. The keys map to
// FormState string fields so every cell is an editable Input.
const DETAIL_FIELDS: { key: keyof FormState; label: string; type?: string }[] = [
  { key: "employee_name", label: "Employee Name" },
  { key: "employee_number", label: "Employee #" },
  { key: "grade", label: "Grade" },
  { key: "designation", label: "Designation" },
  { key: "location", label: "Location" },
  { key: "company", label: "Company" },
  { key: "division", label: "Division" },
  { key: "department", label: "Department" },
  { key: "sub_department", label: "Sub Department" },
  { key: "line_manager_name", label: "Line Manager" },
  { key: "date_of_joining", label: "Date of Joining", type: "date" },
];

const NOTICE_OPTIONS: { value: Exclude<NoticePeriod, "">; label: string }[] = [
  { value: "full", label: "Yes, I will be serving my complete notice period" },
  { value: "partial", label: "Yes, I will be serving partial notice period" },
  { value: "none", label: "No, I will not be serving my notice period" },
];

/** Turn the api() error string ("400: {\"detail\":\"...\"}") into a readable line. */
function friendlyError(e: unknown): string {
  const raw = e instanceof Error ? e.message : String(e ?? "");
  const stripped = raw.replace(/^\s*\d{3}:\s*/, "");
  try {
    const parsed = JSON.parse(stripped);
    const detail = parsed?.detail;
    if (typeof detail === "string" && detail.trim()) return detail;
    if (Array.isArray(detail) && detail[0]?.msg) return String(detail[0].msg);
  } catch {
    /* not JSON — fall through */
  }
  return stripped.trim() || "Something went wrong — please try again.";
}

function statusVariant(status?: string): BadgeProps["variant"] {
  const v = String(status || "").toUpperCase();
  if (/ACCEPT|APPROV|COMPLET/.test(v)) return "success";
  if (/REJECT|DECLIN|CANCEL/.test(v)) return "danger";
  if (/PENDING|SUBMIT|REVIEW|OPEN/.test(v)) return "warning";
  return "muted";
}

type Resignation = {
  resignation_id?: string;
  last_working_day?: string;
  status?: string;
  created_at?: string;
};

export default function ResignationPage() {
  const [form, setForm] = React.useState<FormState>(EMPTY_FORM);
  const [loadingProfile, setLoadingProfile] = React.useState(true);
  const [submitting, setSubmitting] = React.useState(false);
  const [mine, setMine] = React.useState<Resignation[]>([]);
  const [mineLoading, setMineLoading] = React.useState(true);

  const set = React.useCallback(
    (patch: Partial<FormState>) => setForm((f) => ({ ...f, ...patch })),
    [],
  );

  const loadMine = React.useCallback(async () => {
    setMineLoading(true);
    try {
      const r: any = await resignationApi.mine();
      setMine(Array.isArray(r?.resignations) ? r.resignations : []);
    } catch {
      setMine([]);
    } finally {
      setMineLoading(false);
    }
  }, []);

  React.useEffect(() => {
    let active = true;
    (async () => {
      try {
        const p: any = await resignationApi.profile();
        if (!active || !p) return;
        setForm((f) => ({
          ...f,
          employee_name: p.employee_name || "",
          employee_email: p.employee_email || "",
          designation: p.designation || "",
          department: p.department || "",
          location: p.location || "",
          line_manager_name: p.line_manager_name || "",
          line_manager_email: p.line_manager_email || "",
        }));
      } catch {
        /* leave blank — the employee can fill the details in by hand */
      } finally {
        if (active) setLoadingProfile(false);
      }
    })();
    void loadMine();
    return () => {
      active = false;
    };
  }, [loadMine]);

  const canSubmit = form.notice_period !== "" && form.last_working_day.trim() !== "";

  const onWaiverChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const raw = e.target.value;
    if (raw === "") {
      set({ notice_period_waiver_days: null });
      return;
    }
    const n = parseInt(raw, 10);
    if (Number.isNaN(n)) {
      set({ notice_period_waiver_days: null });
      return;
    }
    set({ notice_period_waiver_days: Math.max(1, Math.min(90, n)) });
  };

  const onSubmit = async () => {
    if (!canSubmit || submitting) return;
    setSubmitting(true);
    try {
      const body = {
        ...form,
        notice_period_waiver_days:
          form.notice_period === "partial" ? form.notice_period_waiver_days : null,
      };
      await resignationApi.submit(body);
      toast.success("Your resignation has been submitted to HR");
      await loadMine();
    } catch (e) {
      toast.error(friendlyError(e));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <h1 className="flex items-center gap-2 text-xl font-semibold tracking-tight text-foreground">
            <LogOut className="h-5 w-5 text-muted-foreground" />
            Resignation
          </h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Confirm your details and notice period. Your submission is routed to the People team for review.
          </p>
        </div>
      </div>

      {/* Employee details */}
      <Card>
        <CardHeader>
          <CardTitle>Employee details</CardTitle>
          <CardDescription>
            We prefilled what we have on record. Complete anything that&rsquo;s blank before submitting.
          </CardDescription>
        </CardHeader>
        <CardContent>
          {loadingProfile && (
            <div className="mb-4 flex items-center gap-2 text-sm text-muted-foreground">
              <Loader2 className="h-4 w-4 animate-spin" />
              Loading your details…
            </div>
          )}
          <div className="grid gap-x-5 gap-y-4 sm:grid-cols-2">
            {DETAIL_FIELDS.map((field) => (
              <div key={field.key} className="space-y-1.5">
                <Label htmlFor={field.key} className="text-xs font-medium text-muted-foreground">
                  {field.label}
                </Label>
                <Input
                  id={field.key}
                  type={field.type ?? "text"}
                  value={form[field.key] as string}
                  onChange={(e) => set({ [field.key]: e.target.value } as Partial<FormState>)}
                  placeholder={field.type === "date" ? undefined : field.label}
                />
              </div>
            ))}
          </div>
        </CardContent>
      </Card>

      {/* Questions */}
      <Card>
        <CardHeader>
          <CardTitle>Resignation details</CardTitle>
          <CardDescription>All questions below are required unless noted.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-6">
          {/* Notice period */}
          <div className="space-y-2.5">
            <Label className="text-sm font-medium">
              Please confirm if you would be serving your notice period
            </Label>
            <RadioGroup
              value={form.notice_period}
              onValueChange={(v) => set({ notice_period: v as NoticePeriod })}
              className="gap-2.5"
            >
              {NOTICE_OPTIONS.map((o) => {
                const id = `notice-${o.value}`;
                return (
                  <label
                    key={o.value}
                    htmlFor={id}
                    className="flex cursor-pointer items-start gap-3 rounded-lg border border-border p-3 transition-colors hover:bg-muted/50 has-[[data-state=checked]]:border-primary has-[[data-state=checked]]:bg-primary/5"
                  >
                    <RadioGroupItem value={o.value} id={id} className="mt-0.5" />
                    <span className="text-sm text-foreground">{o.label}</span>
                  </label>
                );
              })}
            </RadioGroup>
          </div>

          {/* Partial waiver days */}
          {form.notice_period === "partial" && (
            <div className="space-y-1.5 rounded-lg border border-border bg-muted/30 p-3">
              <Label htmlFor="waiver-days" className="text-sm font-medium">
                Number of days for your notice period waiver (1-90 days)
              </Label>
              <Input
                id="waiver-days"
                type="number"
                min={1}
                max={90}
                value={form.notice_period_waiver_days ?? ""}
                onChange={onWaiverChange}
                className="max-w-[180px]"
                placeholder="e.g. 30"
              />
            </div>
          )}

          {/* Last working day */}
          <div className="space-y-1.5">
            <Label htmlFor="last-working-day" className="text-sm font-medium">
              What will be your last working day?
            </Label>
            <Input
              id="last-working-day"
              type="date"
              value={form.last_working_day}
              onChange={(e) => set({ last_working_day: e.target.value })}
              className="max-w-[220px]"
            />
          </div>

          {/* Retain official number */}
          <div className="space-y-2.5">
            <Label className="text-sm font-medium">Do you want to retain your official number?</Label>
            <RadioGroup
              value={form.retain_official_number ? "yes" : "no"}
              onValueChange={(v) => set({ retain_official_number: v === "yes" })}
              className="flex gap-6"
            >
              <label htmlFor="retain-yes" className="flex cursor-pointer items-center gap-2 text-sm text-foreground">
                <RadioGroupItem value="yes" id="retain-yes" /> Yes
              </label>
              <label htmlFor="retain-no" className="flex cursor-pointer items-center gap-2 text-sm text-foreground">
                <RadioGroupItem value="no" id="retain-no" /> No
              </label>
            </RadioGroup>
          </div>

          {/* Personal contact number */}
          <div className="space-y-1.5">
            <Label htmlFor="personal-contact" className="text-sm font-medium">
              Please enter your personal contact number
            </Label>
            <Input
              id="personal-contact"
              type="tel"
              value={form.personal_contact_number}
              onChange={(e) => set({ personal_contact_number: e.target.value })}
              className="max-w-sm"
              placeholder="+92 300 1234567"
            />
          </div>

          {/* Personal email */}
          <div className="space-y-1.5">
            <Label htmlFor="personal-email" className="text-sm font-medium">
              Please enter your personal email address
            </Label>
            <Input
              id="personal-email"
              type="email"
              value={form.personal_email}
              onChange={(e) => set({ personal_email: e.target.value })}
              className="max-w-sm"
              placeholder="you@example.com"
            />
          </div>

          {/* Home address */}
          <div className="space-y-1.5">
            <Label htmlFor="home-address" className="text-sm font-medium">
              Please enter your current home address
            </Label>
            <Textarea
              id="home-address"
              value={form.home_address}
              onChange={(e) => set({ home_address: e.target.value })}
              placeholder="House, street, area, city"
              rows={3}
            />
          </div>

          <div className="flex items-center gap-3 pt-1">
            <Button onClick={onSubmit} disabled={!canSubmit} loading={submitting}>
              {!submitting && <Send className="h-4 w-4" />}
              Submit resignation
            </Button>
            {!canSubmit && (
              <span className="text-xs text-muted-foreground">
                Choose a notice-period option and set your last working day to submit.
              </span>
            )}
          </div>
        </CardContent>
      </Card>

      {/* Your submissions */}
      <Card>
        <CardHeader>
          <CardTitle>Your submissions</CardTitle>
          <CardDescription>Resignations you have submitted and their current status.</CardDescription>
        </CardHeader>
        <CardContent className="px-0 pb-0">
          {mineLoading ? (
            <div className="flex items-center gap-2 px-6 pb-6 text-sm text-muted-foreground">
              <Loader2 className="h-4 w-4 animate-spin" />
              Loading…
            </div>
          ) : mine.length === 0 ? (
            <div className="flex flex-col items-center gap-2 px-6 pb-8 pt-2 text-center">
              <Inbox className="h-7 w-7 text-muted-foreground" />
              <p className="text-sm text-muted-foreground">You haven&rsquo;t submitted a resignation yet.</p>
            </div>
          ) : (
            <Table>
              <TableHeader>
                <TableRow className="hover:bg-transparent">
                  <TableHead>Submitted</TableHead>
                  <TableHead>Last working day</TableHead>
                  <TableHead>Status</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {mine.map((r, i) => (
                  <TableRow key={r.resignation_id ?? i}>
                    <TableCell className="text-sm">{(r.created_at || "").slice(0, 10) || "—"}</TableCell>
                    <TableCell className="text-sm">{(r.last_working_day || "").slice(0, 10) || "—"}</TableCell>
                    <TableCell>
                      <Badge variant={statusVariant(r.status)}>
                        {r.status ? String(r.status).replace(/_/g, " ").toLowerCase() : "submitted"}
                      </Badge>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
