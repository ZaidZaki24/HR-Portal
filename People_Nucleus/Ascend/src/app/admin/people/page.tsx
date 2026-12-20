import { PageHeader } from "@/components/ui";
import { PeopleAdmin } from "@/components/admin/PeopleAdmin";
import type { PersonRow } from "@/components/admin/PeopleAdmin";
import { getJobRoles, getUsers } from "@/lib/people";
import { getAllStates } from "@/lib/store";
import { requireAdmin } from "@/lib/session";
import { planProgress } from "@/lib/derive";

export const metadata = { title: "People" };

export default async function AdminPeoplePage() {
  const admin = await requireAdmin();
  const [allUsers, allRoles, states] = await Promise.all([getUsers(), getJobRoles(), getAllStates()]);
  // An administrator sees only the tenants they administer (v2.0 §2).
  const scope = admin.adminTenants?.length ? admin.adminTenants : null;
  const users = scope ? allUsers.filter((u) => scope.includes(u.tenantId ?? "jazz")) : allUsers;
  const roles = scope ? allRoles.filter((r) => !r.tenantId || scope.includes(r.tenantId)) : allRoles;
  const byUser = new Map(states.map((s) => [s.userId, s.state]));

  const people: PersonRow[] = users.map((u) => {
    const state = byUser.get(u.id);
    const plans = state?.plans.filter((p) => p.status !== "archived") ?? [];
    return {
      id: u.id,
      name: u.name,
      email: u.email,
      role: u.role,
      jobRoleId: u.jobRoleId,
      department: u.department,
      location: u.location,
      manager: u.manager,
      avatarInitials: u.avatarInitials,
      active: u.active,
      createdAt: u.createdAt,
      lastSeenAt: u.lastSeenAt,
      measured: state ? Object.keys(state.levels).length : 0,
      assessments: state?.assessments.length ?? 0,
      // Attempts proctoring ended early, and attempts with any warning.
      flagged: state?.assessments.filter((a) => a.integrity?.terminated).length ?? 0,
      warned: state?.assessments.filter((a) => (a.integrity?.violations ?? 0) > 0).length ?? 0,
      plans: plans.length,
      completion: plans.length
        ? Math.round(plans.reduce((s, p) => s + planProgress(p).percent, 0) / plans.length)
        : 0,
      minutes: state ? Object.values(state.activity).reduce((s, m) => s + m, 0) : 0,
      tenantId: u.tenantId ?? "jazz",
      jobTitle: u.jobTitle,
      grade: u.grade,
      jobRoleSource: u.jobRoleSource,
    };
  });

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="People"
        title="Who is on the platform"
        description="Add people, set their access level, and assign the job role that sets which skills they are measured against."
      />
      <PeopleAdmin
        people={people}
        roles={roles}
        currentAdminId={admin.id}
        emailSignIn={process.env.LEARNER_EMAIL_SIGNIN === "true"}
        linked={process.env.NUCLEUS_LINK === "true"}
      />
    </div>
  );
}
