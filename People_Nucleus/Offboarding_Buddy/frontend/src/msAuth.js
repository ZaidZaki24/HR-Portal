/* Sign in with Microsoft (Entra ID) for employees, before their exit interview.
 *
 * The app is registered in Entra as a single-page application, so there is no
 * client secret: MSAL signs in by redirect (PKCE) and asks for an access token for
 * our own API, which the backend verifies (backend/src/entraAuth.js). The settings
 * come from the backend at runtime, so one built image works locally and on the
 * cluster. MSAL is loaded only here, so the admin console doesn't carry it.
 */
let pca = null;
let scope = null;

/** Set up MSAL and finish a sign-in we are returning from. Throws Entra errors (e.g. AADSTS50105). */
export async function initMicrosoft(config) {
  if (pca) return;
  const { PublicClientApplication } = await import("@azure/msal-browser");
  const client = new PublicClientApplication({
    auth: {
      clientId: config.clientId,
      authority: `https://login.microsoftonline.com/${config.tenantId}`,
      // registered in Entra under "Single-page application"; MSAL then returns to
      // the exact page that started the sign-in, ?lang=… included
      redirectUri: `${window.location.origin}/`
    },
    // gone when the tab closes: a shared computer doesn't stay signed in to Jazzmin
    cache: { cacheLocation: "sessionStorage" }
  });
  await client.initialize();
  pca = client;
  scope = config.scope;
  const result = await client.handleRedirectPromise();
  const account = (result && result.account) || client.getActiveAccount() || client.getAllAccounts()[0] || null;
  client.setActiveAccount(account);
}

export function microsoftAccount() {
  return pca ? pca.getActiveAccount() : null;
}

/** Leaves for Microsoft's sign-in page and comes back here. */
export function signInWithMicrosoft() {
  return pca.loginRedirect({ scopes: [scope], prompt: "select_account" });
}

/** A current access token for our API. MSAL caches it and renews it before it expires. */
export async function microsoftToken() {
  const account = microsoftAccount();
  if (!account) throw Object.assign(new Error("Not signed in with Microsoft"), { status: 401, signIn: true });
  try {
    return (await pca.acquireTokenSilent({ scopes: [scope], account })).accessToken;
  } catch (e) {
    /* No redirect from here: this can run mid-greeting, and leaving the page would
       lose it. The welcome screen offers to sign in again instead. */
    throw Object.assign(new Error("Your Microsoft sign-in has expired"), { status: 401, signIn: true, cause: e });
  }
}

/* Signs out of Jazzmin only. A full Microsoft logout would also end their Outlook
   and Teams sessions in this browser, which nobody expects from switching account here. */
export async function signOutMicrosoft() {
  if (!pca) return;
  pca.setActiveAccount(null);
  await pca.clearCache();
}

// Plain-language versions of the Entra errors an employee can actually hit.
const ENTRA_ERRORS = {
  AADSTS50020: "That account isn't a Jazz work account. Sign in with your @jazz.com.pk account (choose “Work or school account” if asked).",
  AADSTS50105: "Your account isn't allowed to use Jazzmin yet. Please contact IT.",
  AADSTS53003: "Your organisation's access policy blocked this sign-in (for example, only company devices are allowed). Please contact IT.",
  AADSTS65001: "Jazzmin hasn't been approved for your organisation yet. Please contact IT.",
  AADSTS50011: "This address isn't registered for Jazzmin sign-in yet. Please contact IT.",
  AADSTS500011: "Jazzmin's sign-in isn't fully set up yet. Please contact IT.",
  AADSTS65005: "Jazzmin's sign-in isn't fully set up yet. Please contact IT.",
  AADSTS70011: "Jazzmin's sign-in isn't fully set up yet. Please contact IT."
};

export function describeMicrosoftError(e) {
  const text = `${(e && e.errorCode) || ""} ${(e && (e.errorMessage || e.message)) || ""}`;
  const code = (text.match(/AADSTS\d+/) || [])[0];
  if (code && ENTRA_ERRORS[code]) return ENTRA_ERRORS[code];
  if (e && e.errorCode === "user_cancelled") return "Sign-in was cancelled.";
  return `Microsoft sign-in didn't complete${code ? ` (${code})` : ""}. Try again, or contact IT if it keeps happening.`;
}
