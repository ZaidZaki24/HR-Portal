import type { Recruiter } from "@/lib/types";

export const recruiters: Recruiter[] = [
  { id: "r1", name: "Marcus Lee", email: "marcus.lee@northwind.com", role: "Senior Technical Recruiter", department: "Engineering", avatar: "https://api.dicebear.com/9.x/glass/svg?seed=Marcus" },
  { id: "r2", name: "Priya Raman", email: "priya.raman@northwind.com", role: "VP, Talent Acquisition", department: "People", avatar: "https://api.dicebear.com/9.x/glass/svg?seed=Priya" },
  { id: "r3", name: "Sofia Alvarez", email: "sofia.alvarez@northwind.com", role: "Interview Proctor", department: "Compliance", avatar: "https://api.dicebear.com/9.x/glass/svg?seed=Sofia" },
  { id: "r4", name: "David Chen", email: "david.chen@northwind.com", role: "Platform Admin", department: "IT", avatar: "https://api.dicebear.com/9.x/glass/svg?seed=David" },
  { id: "r5", name: "Elena Voss", email: "elena.voss@northwind.com", role: "Engineering Director", department: "Engineering", avatar: "https://api.dicebear.com/9.x/glass/svg?seed=Elena" },
  { id: "r6", name: "James Okafor", email: "james.okafor@northwind.com", role: "Technical Recruiter", department: "Data", avatar: "https://api.dicebear.com/9.x/glass/svg?seed=James" },
  { id: "r7", name: "Hana Kim", email: "hana.kim@northwind.com", role: "Recruiting Coordinator", department: "People", avatar: "https://api.dicebear.com/9.x/glass/svg?seed=Hana" },
];

export const currentUser = recruiters[0];

export function recruiterById(id: string) {
  return recruiters.find((r) => r.id === id) ?? recruiters[0];
}
