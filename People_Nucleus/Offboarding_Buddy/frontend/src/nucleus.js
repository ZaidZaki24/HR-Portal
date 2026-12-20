/* People Nucleus is the one place people sign in.
 *
 * - The HR console has no sign-in of its own: without a session it sends people
 *   to the Nucleus hub with ?open=offboarding, which signs them in (if needed)
 *   and opens Offboarding again through the hand-off (/sso).
 * - Signing out returns to the Nucleus hub, still signed in to Nucleus.
 * - A hand-off that fails goes back to the hub with ?problem=offboarding_failed.
 *
 * VITE_NUCLEUS_URL overrides the address; VITE_ADMIN_LOCAL_LOGIN=true brings back
 * the console's own email-code sign-in (break-glass, set at build time).
 */
const NUCLEUS = (import.meta.env.VITE_NUCLEUS_URL || "https://nucleus-people-org.apps.ocpv2.jazz.com.pk").replace(/\/+$/, "");

export const nucleusHub = () => `${NUCLEUS}/hub`;
// Where signing out lands: the Nucleus sign-in page, which also clears the
// Nucleus session (?signedout=1) so it's a real sign out, not just out of here.
export const nucleusSignIn = () => `${NUCLEUS}/login?signedout=1`;
export const nucleusOpenOffboarding = () => `${NUCLEUS}/hub?open=offboarding`;
export const nucleusProblem = reason => `${NUCLEUS}/hub?problem=offboarding_${encodeURIComponent(reason)}`;
export const adminLocalLogin = () => import.meta.env.VITE_ADMIN_LOCAL_LOGIN === "true";
