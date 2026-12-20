import { NextResponse } from "next/server";
import { apiAdmin } from "@/lib/session";
import { syncDirectory } from "@/lib/people";
import { fetchEmployees, graph, graphConfigured } from "@/lib/server/msgraph";

// Paging through ~11,000 directory accounts takes a while.
export const maxDuration = 300;

/** POST /api/admin/people/sync — pull employees from Microsoft Teams (Entra ID). */
export async function POST() {
  const admin = await apiAdmin();
  if (!admin) {
    return NextResponse.json({ error: "Administrator access required." }, { status: 403 });
  }
  // Linked to Nucleus: people (and skills) come from Nucleus, not the Microsoft directory.
  const { nucleusLinked } = await import("@/lib/skills/link");
  if (nucleusLinked()) {
    const { syncFromNucleus } = await import("@/lib/skills/nucleus");
    try {
      const result = await syncFromNucleus();
      const p = result?.people;
      return NextResponse.json({
        source: "nucleus",
        total: p?.total ?? 0, added: p?.added ?? 0, updated: p?.updated ?? 0,
        deactivated: p?.deactivated ?? 0, reactivated: p?.reactivated ?? 0,
        roles: p?.roles ?? null,
        skills: result?.taxonomy.skills, taxonomyRoles: result?.taxonomy.roles,
      });
    } catch (error) {
      console.error("[nucleus-sync]", error);
      return NextResponse.json({ error: error instanceof Error ? error.message : "Nucleus could not be read." }, { status: 502 });
    }
  }
  if (!graphConfigured()) {
    return NextResponse.json(
      { error: "Microsoft Graph is not configured. Set MS_TENANT_ID, MS_CLIENT_ID and MS_CLIENT_SECRET." },
      { status: 409 },
    );
  }
  try {
    const people = await fetchEmployees();
    // Each person lands in the entity their mailbox domain belongs to (N-12).
    const { listTenants, tenantForEmail } = await import("@/lib/skills/service");
    const { ensureSeeded } = await import("@/lib/skills/seed");
    await ensureSeeded();
    const tenants = await listTenants();
    for (const p of people) p.tenantId = tenantForEmail(tenants, p.email) ?? "jazz";
    const result = await syncDirectory(people);
    // Titles mapped to a role land people on it in the layer (S-06); Ascend follows.
    const { pullRolesFromLayer } = await import("@/lib/skills/roles-sync");
    const placed = await pullRolesFromLayer();
    return NextResponse.json({ ...result, placedOnRoles: placed.updated, domains: graph.employeeDomains });
  } catch (error) {
    // "fetch failed" alone says nothing; the network reason is in `cause`.
    const cause = error instanceof Error && error.cause instanceof Error ? ` (${error.cause.message})` : "";
    console.error("[directory-sync]", error);
    return NextResponse.json(
      { error: `${error instanceof Error ? error.message : "The directory could not be read."}${cause}` },
      { status: 502 },
    );
  }
}
