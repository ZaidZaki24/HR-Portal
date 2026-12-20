import type { ActivityItem, Automation } from "@/lib/types";

export const kpis = {
  openJobs: 6,
  openJobsDelta: 12.5,
  activeCandidates: 742,
  activeCandidatesDelta: 8.2,
  interviewsThisWeek: 58,
  interviewsDelta: -4.1,
  timeToHire: 21,
  timeToHireDelta: -14.3,
  offerAcceptance: 84,
  offerAcceptanceDelta: 3.6,
  qualityOfHire: 88,
  qualityOfHireDelta: 5.1,
};

export const hiringFunnel = [
  { stage: "Applied", value: 1284, color: "chart-1" },
  { stage: "Screened", value: 612, color: "chart-2" },
  { stage: "AI Interview", value: 318, color: "chart-3" },
  { stage: "Tech Review", value: 142, color: "chart-4" },
  { stage: "HR Interview", value: 68, color: "chart-5" },
  { stage: "Offer", value: 34, color: "chart-6" },
  { stage: "Hired", value: 27, color: "chart-8" },
];

export const candidateTrends = [
  { month: "Jan", applied: 820, interviewed: 210, hired: 18 },
  { month: "Feb", applied: 910, interviewed: 245, hired: 22 },
  { month: "Mar", applied: 1050, interviewed: 288, hired: 25 },
  { month: "Apr", applied: 980, interviewed: 262, hired: 21 },
  { month: "May", applied: 1180, interviewed: 320, hired: 29 },
  { month: "Jun", applied: 1284, interviewed: 358, hired: 27 },
  { month: "Jul", applied: 742, interviewed: 198, hired: 14 },
];

export const timeToHireSeries = [
  { month: "Jan", days: 32 },
  { month: "Feb", days: 30 },
  { month: "Mar", days: 28 },
  { month: "Apr", days: 26 },
  { month: "May", days: 24 },
  { month: "Jun", days: 22 },
  { month: "Jul", days: 21 },
];

export const offerAcceptanceSeries = [
  { month: "Jan", rate: 74 },
  { month: "Feb", rate: 76 },
  { month: "Mar", rate: 78 },
  { month: "Apr", rate: 79 },
  { month: "May", rate: 81 },
  { month: "Jun", rate: 83 },
  { month: "Jul", rate: 84 },
];

export const sourceEffectiveness = [
  { source: "Referral", candidates: 284, hires: 14, quality: 92 },
  { source: "LinkedIn", candidates: 412, hires: 9, quality: 81 },
  { source: "Job Board", candidates: 356, hires: 3, quality: 68 },
  { source: "Career Site", candidates: 168, hires: 1, quality: 74 },
];

export const skillGaps = [
  { skill: "System Design", demand: 92, supply: 61 },
  { skill: "Kubernetes", demand: 84, supply: 58 },
  { skill: "LLMs / GenAI", demand: 88, supply: 42 },
  { skill: "Distributed Systems", demand: 79, supply: 55 },
  { skill: "Security", demand: 71, supply: 39 },
  { skill: "Data Modeling", demand: 66, supply: 60 },
];

export const departmentPerformance = [
  { dept: "Engineering", open: 4, hired: 12, tth: 22, acceptance: 86 },
  { dept: "Data", open: 2, hired: 6, tth: 24, acceptance: 82 },
  { dept: "Design", open: 1, hired: 3, tth: 19, acceptance: 88 },
  { dept: "Security", open: 1, hired: 2, tth: 28, acceptance: 80 },
];

export const topRecruiters = [
  { id: "r1", name: "Marcus Lee", hires: 12, interviews: 84, acceptance: 88, avatar: "https://api.dicebear.com/9.x/glass/svg?seed=Marcus" },
  { id: "r6", name: "James Okafor", hires: 8, interviews: 61, acceptance: 84, avatar: "https://api.dicebear.com/9.x/glass/svg?seed=James" },
  { id: "r7", name: "Hana Kim", hires: 5, interviews: 47, acceptance: 90, avatar: "https://api.dicebear.com/9.x/glass/svg?seed=Hana" },
  { id: "r2", name: "Priya Raman", hires: 4, interviews: 22, acceptance: 92, avatar: "https://api.dicebear.com/9.x/glass/svg?seed=Priya" },
];

// activity heatmap: interviews per weekday x hour (0=Mon)
export const interviewHeatmap: number[][] = [
  [0, 1, 2, 4, 5, 3, 2, 1, 0],
  [1, 2, 4, 6, 7, 5, 3, 2, 1],
  [1, 3, 5, 8, 9, 6, 4, 2, 1],
  [2, 4, 6, 7, 8, 6, 3, 2, 1],
  [1, 2, 4, 5, 6, 4, 2, 1, 0],
];

export const activity: ActivityItem[] = [
  { id: "a1", actor: "Amelia Foster", action: "completed AI interview for", target: "Senior Backend Engineer", time: "8m ago", type: "interview" },
  { id: "a2", actor: "System", action: "flagged 6 integrity events in", target: "Kenji Tanaka's session", time: "14m ago", type: "integrity" },
  { id: "a3", actor: "Marcus Lee", action: "moved Diego Martins to", target: "Technical Review", time: "32m ago", type: "candidate" },
  { id: "a4", actor: "Lucas Bergström", action: "accepted the offer for", target: "Staff Frontend Engineer", time: "1h ago", type: "offer" },
  { id: "a5", actor: "James Okafor", action: "published a new job", target: "Data Engineer", time: "2h ago", type: "job" },
  { id: "a6", actor: "Automation", action: "auto-shortlisted 4 candidates for", target: "ML Engineer", time: "3h ago", type: "system" },
  { id: "a7", actor: "Grace O'Neill", action: "scored 86 on", target: "Product Designer interview", time: "5h ago", type: "interview" },
];

export const automations: Automation[] = [
  { id: "AUT-01", name: "Auto-shortlist high scorers", trigger: "Evaluation score ≥ 85", status: "active", runs: 142, lastRun: "3h ago", actions: 2 },
  { id: "AUT-02", name: "Notify recruiter on completion", trigger: "Interview completed", status: "active", runs: 318, lastRun: "8m ago", actions: 1 },
  { id: "AUT-03", name: "Trigger onboarding on offer accept", trigger: "Offer accepted", status: "active", runs: 27, lastRun: "1h ago", actions: 3 },
  { id: "AUT-04", name: "Flag low integrity for review", trigger: "Integrity score < 70", status: "active", runs: 41, lastRun: "14m ago", actions: 2 },
  { id: "AUT-05", name: "Auto-reject below threshold", trigger: "Evaluation score < 50", status: "paused", runs: 63, lastRun: "2d ago", actions: 1 },
  { id: "AUT-06", name: "Reminder for scheduled interviews", trigger: "24h before interview", status: "draft", runs: 0, lastRun: "—", actions: 1 },
];
