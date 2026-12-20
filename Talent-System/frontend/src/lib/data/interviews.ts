import type { InterviewSession, IntegrityEvent } from "@/lib/types";

export const interviews: InterviewSession[] = [
  { id: "INT-5501", candidateId: "CAND-8990", candidateName: "Sarah Whitfield", jobTitle: "Senior Backend Engineer", status: "live", scheduledAt: "2026-07-15T14:00:00Z", duration: 45, progress: 62, integrityScore: 82, flags: 3, recruiterId: "r1", language: "English" },
  { id: "INT-5502", candidateId: "CAND-8922", candidateName: "Kenji Tanaka", jobTitle: "Staff Frontend Engineer", status: "live", scheduledAt: "2026-07-15T14:15:00Z", duration: 45, progress: 38, integrityScore: 61, flags: 6, recruiterId: "r1", language: "English" },
  { id: "INT-5503", candidateId: "CAND-8888", candidateName: "Marcus Webb", jobTitle: "Machine Learning Engineer", status: "scheduled", scheduledAt: "2026-07-15T16:00:00Z", duration: 50, progress: 0, flags: 0, recruiterId: "r6", language: "English" },
  { id: "INT-5504", candidateId: "CAND-8855", candidateName: "Tom Andersson", jobTitle: "DevOps / Platform Engineer", status: "scheduled", scheduledAt: "2026-07-15T17:30:00Z", duration: 45, progress: 0, flags: 0, recruiterId: "r1", language: "Swedish" },
  { id: "INT-5505", candidateId: "CAND-9012", candidateName: "Amelia Foster", jobTitle: "Senior Backend Engineer", status: "completed", scheduledAt: "2026-07-14T10:00:00Z", duration: 45, progress: 100, integrityScore: 98, overallScore: 88, flags: 0, recruiterId: "r1", language: "English" },
  { id: "INT-5506", candidateId: "CAND-8901", candidateName: "Olivia Grant", jobTitle: "Machine Learning Engineer", status: "completed", scheduledAt: "2026-07-13T11:00:00Z", duration: 50, progress: 100, integrityScore: 97, overallScore: 87, flags: 1, recruiterId: "r6", language: "English" },
  { id: "INT-5507", candidateId: "CAND-8940", candidateName: "Nadia Rahman", jobTitle: "Staff Frontend Engineer", status: "completed", scheduledAt: "2026-07-13T09:00:00Z", duration: 45, progress: 100, integrityScore: 94, overallScore: 83, flags: 1, recruiterId: "r1", language: "German" },
  { id: "INT-5508", candidateId: "CAND-8820", candidateName: "Grace O'Neill", jobTitle: "Product Designer (Enterprise)", status: "completed", scheduledAt: "2026-07-12T15:00:00Z", duration: 40, progress: 100, integrityScore: 97, overallScore: 86, flags: 0, recruiterId: "r7", language: "English" },
  { id: "INT-5509", candidateId: "CAND-8805", candidateName: "Hassan Malik", jobTitle: "Data Engineer", status: "completed", scheduledAt: "2026-07-14T13:00:00Z", duration: 45, progress: 100, integrityScore: 91, overallScore: 77, flags: 2, recruiterId: "r6", language: "English" },
  { id: "INT-5510", candidateId: "CAND-9007", candidateName: "Diego Martins", jobTitle: "Senior Backend Engineer", status: "no-show", scheduledAt: "2026-07-11T10:00:00Z", duration: 45, progress: 0, flags: 0, recruiterId: "r1", language: "Portuguese" },
];

export const integrityEvents: IntegrityEvent[] = [
  { id: "EVT-01", sessionId: "INT-5502", candidateName: "Kenji Tanaka", type: "Multiple faces detected", category: "environment", severity: "high", timestamp: "12:04", description: "A second face appeared in frame for 8 seconds.", resolved: false },
  { id: "EVT-02", sessionId: "INT-5502", candidateName: "Kenji Tanaka", type: "Window switch", category: "screen", severity: "high", timestamp: "18:22", description: "Application focus left the interview window 4 times.", resolved: false },
  { id: "EVT-03", sessionId: "INT-5502", candidateName: "Kenji Tanaka", type: "Off-screen gaze", category: "behavioral", severity: "medium", timestamp: "20:10", description: "Sustained off-camera gaze pattern (>60% of answer).", resolved: false },
  { id: "EVT-04", sessionId: "INT-5501", candidateName: "Sarah Whitfield", type: "Background voice", category: "environment", severity: "medium", timestamp: "09:41", description: "A second voice was detected in the background.", resolved: false },
  { id: "EVT-05", sessionId: "INT-5501", candidateName: "Sarah Whitfield", type: "Long pause", category: "behavioral", severity: "low", timestamp: "15:03", description: "Unusually long pause (48s) before answering.", resolved: true },
  { id: "EVT-06", sessionId: "INT-5501", candidateName: "Sarah Whitfield", type: "Copy-paste attempt", category: "screen", severity: "medium", timestamp: "22:17", description: "Paste event detected in a free-text response field.", resolved: false },
  { id: "EVT-07", sessionId: "INT-5506", candidateName: "Olivia Grant", type: "Brief face absence", category: "environment", severity: "low", timestamp: "31:55", description: "Candidate left frame for 4 seconds.", resolved: true },
  { id: "EVT-08", sessionId: "INT-5509", candidateName: "Hassan Malik", type: "Virtual camera suspected", category: "device", severity: "medium", timestamp: "02:30", description: "Camera signature matched a known virtual device.", resolved: false },
  { id: "EVT-09", sessionId: "INT-5509", candidateName: "Hassan Malik", type: "Identity confidence dip", category: "identity", severity: "low", timestamp: "27:12", description: "Face-match confidence dropped to 71% momentarily.", resolved: true },
];

export function sessionById(id: string) {
  return interviews.find((i) => i.id === id);
}
export function eventsBySession(id: string) {
  return integrityEvents.filter((e) => e.sessionId === id);
}
