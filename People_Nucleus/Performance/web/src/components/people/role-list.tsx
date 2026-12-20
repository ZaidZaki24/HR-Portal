import { roleLabel } from "@/lib/nav";
import { describeRole, sortRoles } from "@/lib/people";

/** Each role with what it adds, most senior first. Rows, not chips. */
export function RoleList({ roles }: { roles: readonly string[] }) {
  return (
    <dl className="divide-border border-border divide-y border-y">
      {sortRoles(roles).map((role) => (
        <div
          key={role}
          className="grid gap-0.5 py-2.5 sm:grid-cols-[10rem_1fr] sm:gap-4"
        >
          <dt className="text-sm font-medium">{roleLabel(role)}</dt>
          <dd className="text-muted-foreground text-sm">
            {describeRole(role)}
          </dd>
        </div>
      ))}
    </dl>
  );
}
