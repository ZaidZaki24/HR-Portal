/**
 * Ascend linked to the Nucleus database (NUCLEUS_LINK=true).
 *
 * Skills, roles and role requirements come from the Nucleus skills taxonomy
 * (read straight from the Nucleus database with Nucleus's login, see @/lib/server/nucleus-db)
 * and people from Nucleus's current employees + hires. Nucleus is the only
 * place they change: Ascend's own editing of skills and roles is refused.
 * No imports, so the skills service can use it without a cycle.
 */
export const nucleusLinked = () => process.env.NUCLEUS_LINK === "true";

/** The system actor the Nucleus sync writes as; the only one allowed to change skills and roles when linked. */
export const NUCLEUS_SYSTEM = "nucleus";

/** The tenant Nucleus roles belong to. */
export const nucleusTenant = () => (process.env.NUCLEUS_TENANT || "jazz").trim();
