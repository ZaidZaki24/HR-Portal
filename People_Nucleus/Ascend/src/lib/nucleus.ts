/**
 * People Nucleus is the one place people sign in. Ascend has no sign-in page of
 * its own in normal use:
 *
 *  - Someone who opens Ascend without a session is sent to the Nucleus hub with
 *    ?open=ascend. Nucleus asks them to sign in if needed, then opens Ascend
 *    through the single-sign-on hand-off (/sso), so they arrive signed in.
 *  - Signing out of Ascend ends the Ascend session and returns them to the
 *    Nucleus hub, still signed in to Nucleus.
 *  - A hand-off Ascend refuses goes back to the hub with ?problem=ascend_<reason>,
 *    which the hub explains.
 *
 * Ascend's own sign-in form stays in use when single sign-on can't work yet
 * (ASCEND_SSO_SECRET not set on this deployment), so nobody is locked out, and
 * ASCEND_LOCAL_LOGIN=true forces it back (break-glass). Edge-safe: used by the
 * middleware.
 */

const DEFAULT_NUCLEUS = "https://nucleus-people-org.apps.ocpv2.jazz.com.pk";

export function nucleusUrl(): string {
  return (process.env.NUCLEUS_URL || DEFAULT_NUCLEUS).replace(/\/+$/, "");
}

/** The Nucleus hub, opening Ascend again (after the Nucleus sign-in if needed). */
export function nucleusOpenAscend(): string {
  return `${nucleusUrl()}/hub?open=ascend`;
}

/** The Nucleus hub, with nothing opened. */
export function nucleusHub(): string {
  return `${nucleusUrl()}/hub`;
}

/** The Nucleus sign-in page, where signing out lands (and which clears the
 * Nucleus session too, so it's a real sign out — not just out of Ascend). */
export function nucleusSignIn(): string {
  return `${nucleusUrl()}/login?signedout=1`;
}

/** The Nucleus hub, explaining why a hand-off was refused. */
export function nucleusProblem(reason: string): string {
  return `${nucleusUrl()}/hub?problem=${encodeURIComponent(`ascend_${reason}`)}`;
}

/** Single sign-on from Nucleus is configured (same rule as lib/sso.ts). */
export function ssoConfigured(): boolean {
  return (process.env.ASCEND_SSO_SECRET || "").trim().length >= 16;
}

/** Whether Ascend's own sign-in form is in use: forced on, or single sign-on
 * isn't configured yet (so people can still get in). */
export function localLoginEnabled(): boolean {
  return process.env.ASCEND_LOCAL_LOGIN === "true" || !ssoConfigured();
}
