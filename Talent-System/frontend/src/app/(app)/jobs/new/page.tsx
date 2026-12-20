"use client";

/**
 * Create a job posting.
 *
 * The field set mirrors a real Jazz careers posting (Grade Level, Location,
 * Last Date to Apply, Responsibilities, Deliverables, Requirements, Experience
 * & Education, Benefits) so HR can paste straight from the posting they already
 * wrote. Bullet sections are one-per-line — that's how they arrive from Word.
 *
 * This isn't just a record: the JD is what the interview is built from. The
 * responsibilities and requirements become scenario material, and the
 * competency framework is the only yardstick the evaluator scores against —
 * which is why a job can't be published without one.
 */

import * as React from "react";
import { useRouter } from "next/navigation";
import {
  Check, ArrowLeft, ArrowRight, Briefcase, Target, Bot, FileText, Trash2, Plus, Loader2,
} from "lucide-react";
import { Breadcrumbs } from "@/components/shared/breadcrumbs";
import { SectionCard } from "@/components/shared/section-card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select";
import { jobsApi } from "@/lib/api";
import { toast } from "sonner";
import { cn } from "@/lib/utils";

const steps = [
  { id: "details", label: "Core Details", icon: Briefcase },
  { id: "posting", label: "The Posting", icon: FileText },
  { id: "competencies", label: "Competencies", icon: Target },
  { id: "interview", label: "Interview", icon: Bot },
  { id: "review", label: "Review", icon: Check },
];

type Competency = { competency: string; weightage: number; pass_threshold: number; rubric: string };

const DEFAULT_COMPETENCIES: Competency[] = [
  { competency: "", weightage: 3, pass_threshold: 60, rubric: "" },
];

const countLines = (s: string) => s.split("\n").map((l) => l.trim()).filter(Boolean).length;

export default function CreateJobPage() {
  const router = useRouter();
  const [step, setStep] = React.useState(0);
  const [saving, setSaving] = React.useState(false);
  const isLast = step === steps.length - 1;

  // ── core details ──
  const [title, setTitle] = React.useState("");
  const [gradeLevel, setGradeLevel] = React.useState("");
  const [location, setLocation] = React.useState("");
  const [lastDate, setLastDate] = React.useState("");
  const [department, setDepartment] = React.useState("");
  const [technicalDomain, setTechnicalDomain] = React.useState("");
  const [experienceLevel, setExperienceLevel] = React.useState("");
  const [workModel, setWorkModel] = React.useState("");
  const [hiringManager, setHiringManager] = React.useState("");

  // ── the posting ──
  const [description, setDescription] = React.useState("");
  const [responsibilities, setResponsibilities] = React.useState("");
  const [deliverables, setDeliverables] = React.useState("");
  const [requirements, setRequirements] = React.useState("");
  const [experienceEducation, setExperienceEducation] = React.useState("");
  const [benefits, setBenefits] = React.useState("");
  const [requiredSkills, setRequiredSkills] = React.useState("");
  const [preferredSkills, setPreferredSkills] = React.useState("");

  // ── competencies + interview ──
  const [comps, setComps] = React.useState<Competency[]>(DEFAULT_COMPETENCIES);
  const [totalQuestions, setTotalQuestions] = React.useState(12);
  const [language, setLanguage] = React.useState("en-US");

  const validComps = comps.filter((c) => c.competency.trim());
  const totalWeight = validComps.reduce((s, c) => s + (Number(c.weightage) || 0), 0);

  function setComp(i: number, patch: Partial<Competency>) {
    setComps((cs) => cs.map((c, idx) => (idx === i ? { ...c, ...patch } : c)));
  }

  // What blocks publishing, and why — surfaced on the review step rather than
  // failing silently at submit.
  const problems: string[] = [];
  if (!title.trim()) problems.push("Job title is required.");
  if (!description.trim() && !responsibilities.trim())
    problems.push("Add a job description or key responsibilities — the interview questions are built from them.");
  if (validComps.length === 0)
    problems.push("Add at least one competency — it's the only yardstick the evaluator scores against.");

  async function publish() {
    if (problems.length) { setStep(4); toast.error(problems[0]); return; }
    setSaving(true);
    try {
      const job: any = await jobsApi.create({
        title, grade_level: gradeLevel, location, last_date_to_apply: lastDate,
        department, technical_domain: technicalDomain, experience_level: experienceLevel,
        work_model: workModel, hiring_manager: hiringManager,
        description,
        key_responsibilities: responsibilities,
        key_deliverables: deliverables,
        requirements,
        experience_education: experienceEducation,
        benefits,
        required_skills: requiredSkills,
        preferred_skills: preferredSkills,
        total_questions: totalQuestions,
        language,
      });

      // Competencies are a separate resource; without them the evaluation has
      // no rubric, so a failure here must not look like success.
      try {
        await jobsApi.setCompetencies(job.job_id, validComps.map((c) => ({
          competency: c.competency.trim(),
          weightage: Number(c.weightage) || 1,
          pass_threshold: Number(c.pass_threshold) || 50,
          rubric: c.rubric.trim(),
        })));
      } catch (e: any) {
        toast.error(`Job created, but competencies failed to save: ${e?.message || e}`);
        router.push(`/jobs/${job.job_id}`);
        return;
      }

      toast.success(`"${job.title}" published`);
      router.push(`/jobs/${job.job_id}`);
    } catch (e: any) {
      toast.error(e?.message || "Couldn't create the job");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="mx-auto max-w-4xl space-y-6 pb-10">
      <Breadcrumbs items={[{ label: "Jobs", href: "/jobs" }, { label: "Create job" }]} />
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Create a new job</h1>
        <p className="text-sm text-muted-foreground">
          The posting you write here is what the AI builds the interview from.
        </p>
      </div>

      {/* Stepper */}
      <div className="flex items-center justify-between rounded-xl border border-border bg-card p-4">
        {steps.map((s, i) => (
          <React.Fragment key={s.id}>
            <button onClick={() => setStep(i)} className="flex items-center gap-2.5">
              <span className={cn(
                "flex h-8 w-8 items-center justify-center rounded-full text-sm font-semibold transition-colors",
                i < step ? "bg-success text-success-foreground"
                  : i === step ? "bg-primary text-primary-foreground"
                    : "bg-muted text-muted-foreground",
              )}>
                {i < step ? <Check className="h-4 w-4" /> : i + 1}
              </span>
              <span className={cn("hidden text-sm font-medium sm:inline",
                i === step ? "text-foreground" : "text-muted-foreground")}>{s.label}</span>
            </button>
            {i < steps.length - 1 && <div className={cn("mx-2 h-px flex-1", i < step ? "bg-success" : "bg-border")} />}
          </React.Fragment>
        ))}
      </div>

      {/* ── 0. core details ────────────────────────────────────────────── */}
      {step === 0 && (
        <SectionCard title="Core Details" description="How the role appears on the careers site">
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="sm:col-span-2">
              <Label>Job title <span className="text-destructive">*</span></Label>
              <Input className="mt-1" value={title} onChange={(e) => setTitle(e.target.value)}
                placeholder="e.g. Stream Head Process Improvement & Management" />
            </div>
            <div>
              <Label>Grade level</Label>
              <Input className="mt-1" value={gradeLevel} onChange={(e) => setGradeLevel(e.target.value)}
                placeholder="e.g. L3" />
            </div>
            <div>
              <Label>Location</Label>
              <Input className="mt-1" value={location} onChange={(e) => setLocation(e.target.value)}
                placeholder="e.g. Islamabad" />
            </div>
            <div>
              <Label>Last date to apply</Label>
              <Input type="date" className="mt-1" value={lastDate} onChange={(e) => setLastDate(e.target.value)} />
            </div>
            <div>
              <Label>Department</Label>
              <Input className="mt-1" value={department} onChange={(e) => setDepartment(e.target.value)}
                placeholder="e.g. Enterprise Solutions" />
            </div>
            <div>
              <Label>Technical domain</Label>
              <Input className="mt-1" value={technicalDomain} onChange={(e) => setTechnicalDomain(e.target.value)}
                placeholder="e.g. Business Process Management / Automation" />
            </div>
            <div>
              <Label>Experience level</Label>
              <Input className="mt-1" value={experienceLevel} onChange={(e) => setExperienceLevel(e.target.value)}
                placeholder="e.g. 6–8 years" />
            </div>
            <div>
              <Label>Work model</Label>
              <Select value={workModel} onValueChange={setWorkModel}>
                <SelectTrigger className="mt-1"><SelectValue placeholder="Select" /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="onsite">On-site</SelectItem>
                  <SelectItem value="hybrid">Hybrid</SelectItem>
                  <SelectItem value="remote">Remote</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div>
              <Label>Hiring manager</Label>
              <Input className="mt-1" value={hiringManager} onChange={(e) => setHiringManager(e.target.value)}
                placeholder="e.g. Head of Digital Transformation" />
            </div>
          </div>
          <p className="mt-4 text-xs text-muted-foreground">
            <span className="font-medium text-foreground">Experience level matters.</span>{" "}
            It calibrates every question — a 6–8 year candidate gets architecture and
            org-level scenarios, a 1–2 year candidate gets focused debugging ones.
          </p>
        </SectionCard>
      )}

      {/* ── 1. the posting ─────────────────────────────────────────────── */}
      {step === 1 && (
        <div className="space-y-4">
          <SectionCard title="Job Description" description="What is this role? Paste it straight from the posting.">
            <Textarea className="min-h-[130px]" value={description} onChange={(e) => setDescription(e.target.value)}
              placeholder="The Stream Head Process Improvement & Management is responsible for defining and driving the enterprise-wide process management and continuous improvement strategy…" />
          </SectionCard>

          <SectionCard
            title="Key Responsibilities"
            description="One per line. These become the scenarios the candidate is tested on."
            actions={<Badge variant="muted">{countLines(responsibilities)} items</Badge>}
          >
            <Textarea className="min-h-[150px] font-mono text-xs" value={responsibilities}
              onChange={(e) => setResponsibilities(e.target.value)}
              placeholder={"Define and execute the process improvement and operational excellence strategy…\nLead and mentor the Process Improvement & Management team…\nDrive enterprise-wide process transformation initiatives…"} />
          </SectionCard>

          <SectionCard
            title="Key Deliverables"
            description="One per line. What success in this role actually looks like."
            actions={<Badge variant="muted">{countLines(deliverables)} items</Badge>}
          >
            <Textarea className="min-h-[110px] font-mono text-xs" value={deliverables}
              onChange={(e) => setDeliverables(e.target.value)}
              placeholder={"Enterprise-wide standardized and optimized business processes.\nExecutive dashboards providing insights into process performance…"} />
          </SectionCard>

          <SectionCard
            title="Requirements"
            description="One per line. Each is cross-checked against the candidate's CV."
            actions={<Badge variant="muted">{countLines(requirements)} items</Badge>}
          >
            <Textarea className="min-h-[150px] font-mono text-xs" value={requirements}
              onChange={(e) => setRequirements(e.target.value)}
              placeholder={"Proven leadership experience in driving enterprise-wide process transformation…\nStrong understanding of Business Process Management (BPM)…"} />
          </SectionCard>

          <SectionCard
            title="Experience & Educational Requirements"
            description="One per line."
            actions={<Badge variant="muted">{countLines(experienceEducation)} items</Badge>}
          >
            <Textarea className="min-h-[110px] font-mono text-xs" value={experienceEducation}
              onChange={(e) => setExperienceEducation(e.target.value)}
              placeholder={"Bachelor's degree in Business Administration, Engineering, Computer Science…\n6-8 years of relevant experience in Process Management…\nCertifications such as Lean Six Sigma Green Belt/Black Belt, BPM, PMP…"} />
          </SectionCard>

          <div className="grid gap-4 sm:grid-cols-2">
            <SectionCard title="Required Skills" description="One per line — probed hard in the interview.">
              <Textarea className="min-h-[100px] font-mono text-xs" value={requiredSkills}
                onChange={(e) => setRequiredSkills(e.target.value)}
                placeholder={"Business Process Management\nProcess Mining\nIntelligent Automation"} />
            </SectionCard>
            <SectionCard title="Preferred Skills" description="One per line — nice to have.">
              <Textarea className="min-h-[100px] font-mono text-xs" value={preferredSkills}
                onChange={(e) => setPreferredSkills(e.target.value)}
                placeholder={"Generative AI\nConversational AI\nLean Six Sigma"} />
            </SectionCard>
          </div>

          <SectionCard title="Benefits" description="Shown to candidates. Not used for scoring.">
            <Textarea className="min-h-[100px]" value={benefits} onChange={(e) => setBenefits(e.target.value)}
              placeholder="Why join JazzWorld? As a certified Top Employer…" />
          </SectionCard>
        </div>
      )}

      {/* ── 2. competencies ────────────────────────────────────────────── */}
      {step === 2 && (
        <SectionCard
          title="Competency Framework"
          description="The only yardstick the evaluator scores against. Weights are relative, not percentages."
          actions={<Badge variant={totalWeight ? "success" : "muted"}>total weight {totalWeight}</Badge>}
        >
          <div className="space-y-3">
            {comps.map((c, i) => (
              <div key={i} className="space-y-2 rounded-lg border border-border p-3">
                <div className="flex items-center gap-3">
                  <Input value={c.competency} onChange={(e) => setComp(i, { competency: e.target.value })}
                    placeholder="e.g. Process Transformation & BPR" className="flex-1" />
                  <div className="flex items-center gap-1.5">
                    <Label className="text-xs text-muted-foreground">Weight</Label>
                    <Input type="number" min={1} max={10} value={c.weightage}
                      onChange={(e) => setComp(i, { weightage: Number(e.target.value) })} className="w-16" />
                  </div>
                  <div className="flex items-center gap-1.5">
                    <Label className="text-xs text-muted-foreground">Pass</Label>
                    <Input type="number" min={0} max={100} value={c.pass_threshold}
                      onChange={(e) => setComp(i, { pass_threshold: Number(e.target.value) })} className="w-16" />
                  </div>
                  <Button variant="ghost" size="icon" onClick={() => setComps((cs) => cs.filter((_, x) => x !== i))}
                    disabled={comps.length === 1}>
                    <Trash2 className="h-4 w-4" />
                  </Button>
                </div>
                <Textarea value={c.rubric} onChange={(e) => setComp(i, { rubric: e.target.value })}
                  className="min-h-[60px] text-xs"
                  placeholder="Rubric — what does a strong answer look like? e.g. Can redesign an end-to-end process, quantify the before/after, and defend the trade-offs they made." />
              </div>
            ))}
            <Button variant="outline" className="w-full border-dashed"
              onClick={() => setComps((cs) => [...cs, { competency: "", weightage: 2, pass_threshold: 55, rubric: "" }])}>
              <Plus className="h-4 w-4" /> Add competency
            </Button>
          </div>
          <p className="mt-3 text-xs text-muted-foreground">
            A candidate scoring below <span className="font-medium text-foreground">Pass</span> on any
            competency can never be auto-shortlisted, regardless of their overall score.
          </p>
        </SectionCard>
      )}

      {/* ── 3. interview ───────────────────────────────────────────────── */}
      {step === 3 && (
        <SectionCard title="Interview Settings">
          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <Label>Number of questions</Label>
              <Input type="number" min={5} max={20} className="mt-1" value={totalQuestions}
                onChange={(e) => setTotalQuestions(Number(e.target.value))} />
              <p className="mt-1 text-xs text-muted-foreground">Q1 is an introduction; the rest are scenarios.</p>
            </div>
            <div>
              <Label>Language</Label>
              <Select value={language} onValueChange={setLanguage}>
                <SelectTrigger className="mt-1"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="en-US">English (US)</SelectItem>
                  <SelectItem value="ur-PK">Urdu (Pakistan)</SelectItem>
                </SelectContent>
              </Select>
              <p className="mt-1 text-xs text-muted-foreground">
                Candidates may answer in English, Urdu or a mix either way — it's never penalised.
              </p>
            </div>
          </div>
        </SectionCard>
      )}

      {/* ── 4. review ──────────────────────────────────────────────────── */}
      {step === 4 && (
        <div className="space-y-4">
          {problems.length > 0 && (
            <SectionCard title="Before you publish">
              <div className="space-y-2">
                {problems.map((p, i) => (
                  <p key={i} className="text-sm text-amber-500">· {p}</p>
                ))}
              </div>
            </SectionCard>
          )}
          <SectionCard title="Review & Publish">
            <div className="space-y-3 text-sm">
              {([
                ["Title", title || "—"],
                ["Grade / Location", [gradeLevel, location].filter(Boolean).join(" · ") || "—"],
                ["Last date to apply", lastDate || "—"],
                ["Experience level", experienceLevel || "—"],
                ["Responsibilities", `${countLines(responsibilities)} items`],
                ["Deliverables", `${countLines(deliverables)} items`],
                ["Requirements", `${countLines(requirements)} items`],
                ["Required skills", `${countLines(requiredSkills)} items`],
                ["Competencies", `${validComps.length} defined · total weight ${totalWeight}`],
                ["Interview", `${totalQuestions} questions · ${language === "ur-PK" ? "Urdu" : "English (US)"}`],
              ] as [string, string][]).map(([k, v]) => (
                <div key={k} className="flex justify-between border-b border-border pb-2">
                  <span className="text-muted-foreground">{k}</span>
                  <span className="font-medium">{v}</span>
                </div>
              ))}
            </div>
          </SectionCard>
        </div>
      )}

      <div className="flex items-center justify-between">
        <Button variant="ghost" onClick={() => (step === 0 ? router.push("/jobs") : setStep(step - 1))}>
          <ArrowLeft className="h-4 w-4" /> {step === 0 ? "Cancel" : "Back"}
        </Button>
        <Button onClick={() => (isLast ? publish() : setStep(step + 1))} disabled={saving}>
          {saving
            ? <><Loader2 className="h-4 w-4 animate-spin" /> Publishing…</>
            : isLast
              ? "Publish job"
              : <>Continue <ArrowRight className="h-4 w-4" /></>}
        </Button>
      </div>
    </div>
  );
}
