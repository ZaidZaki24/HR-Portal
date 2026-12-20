import "server-only";
import { db } from "@/lib/server/pg";
import { getUsers, lockUsers } from "@/lib/people";
import { writeCollection } from "@/lib/store";

/**
 * The layer places people on roles (cold start load, S-43; a title mapped to
 * a role, S-06). Ascend's own copy of who holds which role follows it, so
 * the assessment and plan see the same role the layer does.
 */
export function pullRolesFromLayer(): Promise<{ updated: number }> {
  return lockUsers(async () => {
    const rows = await (await db("skills")).query<{ id: string; role_id: string | null }>(
      "SELECT id, role_id FROM person WHERE role_id IS NOT NULL",
    );
    const byId = new Map(rows.map((r) => [r.id, r.role_id]));
    const users = await getUsers();
    let updated = 0;
    for (const u of users) {
      const roleId = byId.get(u.id);
      if (roleId && u.jobRoleId !== roleId) {
        u.jobRoleId = roleId;
        updated++;
      }
    }
    // Written straight to the collection: these changes came from the layer.
    if (updated) await writeCollection("users.json", users);
    return { updated };
  });
}
