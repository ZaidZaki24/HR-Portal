// ── Domain types for Nucleus ───────────────────────────────────────

export type JobStatus = "open" | "draft" | "paused" | "closed" | "filled";
export type WorkModel = "Remote" | "Hybrid" | "On-site";
export type CandidateStage =
  | "Applied"
  | "Screening"
  | "AI Interview"
  | "Technical Review"
  | "HR Interview"
  | "Offer"
  | "Hired"
  | "Rejected";
export type InterviewStatus = "scheduled" | "live" | "completed" | "no-show" | "cancelled";
export type RiskLevel = "low" | "medium" | "high";
export type Recommendation = "strong-hire" | "hire" | "lean-hire" | "no-hire";

export interface Recruiter {
  id: string;
  name: string;
  email: string;
  role: string;
  avatar?: string;
  department: string;
}

export interface Competency {
  id: string;
  name: string;
  weight: number; // percentage
  threshold: number; // pass threshold 0-100
  score?: number; // candidate score
  subCompetencies?: { name: string; score?: number }[];
}

export interface Job {
  id: string;
  title: string;
  department: string;
  domain: string;
  location: string;
  workModel: WorkModel;
  experience: string;
  status: JobStatus;
  salaryMin: number;
  salaryMax: number;
  hiringManager: string;
  recruiterId: string;
  applicants: number;
  interviewed: number;
  shortlisted: number;
  createdAt: string;
  requiredSkills: string[];
  preferredSkills: string[];
  competencies: Competency[];
  pipeline: string[];
}

export interface Candidate {
  id: string;
  name: string;
  email: string;
  phone: string;
  location: string;
  title: string;
  avatar?: string;
  jobId: string;
  jobTitle: string;
  stage: CandidateStage;
  appliedAt: string;
  resumeMatch?: number;
  jobMatch?: number;
  skillGap: number;
  overallScore?: number;
  percentile?: number;
  rank?: number;
  poolSize?: number;
  recommendation?: Recommendation;
  interviewStatus?: string;
  interviewCount?: number;
  riskLevel?: RiskLevel;
  integrityScore?: number;
  experienceYears: number;
  skills: string[];
  education: string;
  currentCompany: string;
  tags: string[];
  competencies?: Competency[];
  source: string;
  isInternal?: boolean;
  priorApplications?: number;
  prevEvalNotShortlisted?: boolean;
  // The recruiter's hiring decision (set from a job's Hiring Decision tab).
  decision?: "HIRED" | "LATER" | "REJECTED";
}

export interface InterviewSession {
  id: string;
  candidateId: string;
  candidateName: string;
  jobTitle: string;
  status: InterviewStatus;
  scheduledAt: string;
  duration: number; // minutes
  progress: number; // percent
  integrityScore?: number;
  overallScore?: number;
  flags: number;
  recruiterId: string;
  language: string;
}

export interface IntegrityEvent {
  id: string;
  sessionId: string;
  candidateName: string;
  type: string;
  category: "identity" | "device" | "screen" | "environment" | "behavioral";
  severity: RiskLevel;
  timestamp: string; // interview time offset e.g. "12:04"
  description: string;
  resolved: boolean;
}

export interface ActivityItem {
  id: string;
  actor: string;
  action: string;
  target: string;
  time: string;
  type: "job" | "candidate" | "interview" | "offer" | "integrity" | "system";
}

export interface Automation {
  id: string;
  name: string;
  trigger: string;
  status: "active" | "paused" | "draft";
  runs: number;
  lastRun: string;
  actions: number;
}
