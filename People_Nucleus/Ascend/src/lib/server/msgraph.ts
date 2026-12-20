import "server-only";

/* ==================================================================== *
 * Microsoft Graph — reading the employee directory.
 *
 * App-only (client credentials) access with the Teams app registration.
 * Needs the User.Read.All application permission, which this registration
 * has. Read-only: nothing here writes to the directory.
 * ==================================================================== */

export const graph = {
  tenantId: process.env.MS_TENANT_ID ?? "",
  clientId: process.env.MS_CLIENT_ID ?? "",
  clientSecret: process.env.MS_CLIENT_SECRET ?? "",
  /**
   * Which mailbox domains count as employees. The directory also holds
   * guests, vendor call-centre staff and contractors on their own domains;
   * those are left out unless listed here (comma-separated).
   */
  employeeDomains: (process.env.MS_EMPLOYEE_DOMAINS ?? "jazz.com.pk,jazzcash.pk,jazzcash.com.pk,mobilinkbank.com,jazzsure.pk,jazzsure.com.pk")
    .split(",")
    .map((d) => d.trim().toLowerCase())
    .filter(Boolean),
};

export const graphConfigured = () => Boolean(graph.tenantId && graph.clientId && graph.clientSecret);

let cached: { token: string; expires: number } | null = null;

async function token(): Promise<string> {
  if (cached && cached.expires > Date.now() + 60_000) return cached.token;
  const response = await fetch(`https://login.microsoftonline.com/${graph.tenantId}/oauth2/v2.0/token`, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "client_credentials",
      client_id: graph.clientId,
      client_secret: graph.clientSecret,
      scope: "https://graph.microsoft.com/.default",
    }),
  });
  const data = (await response.json()) as { access_token?: string; expires_in?: number; error_description?: string };
  if (!data.access_token) {
    throw new Error(`Microsoft sign-in failed: ${data.error_description?.split("\n")[0] ?? response.status}`);
  }
  cached = { token: data.access_token, expires: Date.now() + (data.expires_in ?? 3600) * 1000 };
  return cached.token;
}

export interface DirectoryPerson {
  id: string;
  name: string;
  email: string;
  department: string;
  jobTitle: string;
  location: string;
  /** The line manager's directory id; null when the directory has none. */
  managerExternalId?: string | null;
  managerName?: string;
  /** Directory company name, e.g. "Jazz". */
  company?: string;
  /** The entity, from the mailbox domain (filled in by the sync). */
  tenantId?: string;
}

interface GraphUser {
  id: string;
  displayName?: string;
  mail?: string | null;
  department?: string | null;
  jobTitle?: string | null;
  officeLocation?: string | null;
  accountEnabled?: boolean;
  userType?: string | null;
  companyName?: string | null;
  manager?: { id?: string; displayName?: string } | null;
}

/** Directory entries that are mailboxes, not people. */
const NOT_PEOPLE = new Set(["service account", "meeting room", "shared mailbox", "resource"]);

/**
 * Every active employee in the directory: enabled member accounts with a
 * mailbox on one of the employee domains. Follows Graph's paging to the end.
 */
export async function fetchEmployees(): Promise<DirectoryPerson[]> {
  const select = "id,displayName,mail,department,jobTitle,officeLocation,accountEnabled,userType,companyName";
  // Expanding the manager caps a page at 100 people, so this takes ~100 pages
  // for the whole directory; it is the only way to read managers in bulk.
  let url: string | undefined =
    `https://graph.microsoft.com/v1.0/users?$select=${select}&$expand=manager($select=id,displayName)&$top=100`;
  const people: DirectoryPerson[] = [];

  for (let page = 0; url && page < 400; page++) {
    const response = await fetch(url, { headers: { authorization: `Bearer ${await token()}` } });
    const data = (await response.json()) as { value?: GraphUser[]; "@odata.nextLink"?: string; error?: { message?: string } };
    if (!response.ok) throw new Error(`Microsoft Graph: ${data.error?.message ?? response.status}`);
    for (const u of data.value ?? []) {
      const email = u.mail?.trim().toLowerCase();
      const domain = email?.split("@")[1];
      if (!email || !domain || !graph.employeeDomains.includes(domain)) continue;
      if (u.accountEnabled === false || (u.userType && u.userType !== "Member")) continue;
      if (NOT_PEOPLE.has(u.companyName?.trim().toLowerCase() ?? "")) continue;
      people.push({
        id: u.id,
        name: u.displayName?.trim() || email,
        email,
        department: u.department?.trim() ?? "",
        jobTitle: u.jobTitle?.trim() ?? "",
        location: u.officeLocation?.trim() ?? "",
        managerExternalId: u.manager?.id ?? null,
        managerName: u.manager?.displayName?.trim() || undefined,
        company: u.companyName?.trim() || undefined,
      });
    }
    url = data["@odata.nextLink"];
  }
  return people;
}
