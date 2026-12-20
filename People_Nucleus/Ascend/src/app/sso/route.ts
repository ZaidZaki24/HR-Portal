import { NextResponse } from "next/server";
import { SESSION_COOKIE, sessionCookieOptions, signSession } from "@/lib/auth";
import { ensureConfiguredAdmin, findUserByEmail, getUsers, lockUsers, provisionFromNucleus, saveUsers } from "@/lib/people";
import { ssoEnabled, verifyNucleusSso } from "@/lib/sso";
import { localLoginEnabled, nucleusProblem } from "@/lib/nucleus";
import { publicUrl } from "@/lib/public-url";

/**
 * GET /sso?t=<token> — single sign-on landing for the Nucleus hand-off.
 *
 * Nucleus (the People Nucleus hub) sends someone here with a short-lived signed
 * token for who they are. We verify it, find their existing Ascend account by
 * email, and sign them straight in — admins to the console, learners to home —
 * with no second sign-in. Everyone lands on the learner side (admins switch with
 * the header button). People we don't know (no Ascend account yet) are sent
 * back to the Nucleus hub with a short note; we never create an account from a
 * hand-off, so who can learn here stays managed in Admin → People / the
 * directory sync.
 */
export async function GET(request: Request) {
  const token = new URL(request.url).searchParams.get("t") ?? undefined;
  // A refused hand-off goes back to the Nucleus hub, which explains why (there
  // is no Ascend sign-in page to fall back to, unless the break-glass is on).
  const bounce = (reason: string) =>
    NextResponse.redirect(
      localLoginEnabled() ? publicUrl(`/login?sso=${reason}`, request) : nucleusProblem(reason),
    );

  // Not configured on this deployment: fall back to normal sign-in.
  if (!ssoEnabled()) return bounce("unavailable");

  const identity = await verifyNucleusSso(token);
  if (!identity) return bounce("invalid");

  // Someone Nucleus lists (a current employee or a Nucleus hire) but Ascend
  // hasn't seen yet gets their account now, rather than waiting for the sync.
  let user = await findUserByEmail(identity.email);
  if (!user || !user.active) user = (await provisionFromNucleus(identity.email)) ?? user;
  // ASCEND_ADMIN_EMAILS: listed people are administrators (account created if needed).
  user = (await ensureConfiguredAdmin(identity.email)) ?? user;
  if (!user || !user.active) return bounce("notfound");

  const session = await signSession({ sub: user.id, role: user.role, name: user.name });

  // Stamp last seen, exactly as a password sign-in does, serialised so it can't
  // clobber a concurrent admin edit of the people list.
  await lockUsers(async () => {
    const users = await getUsers();
    const record = users.find((u) => u.id === user.id);
    if (record) {
      record.lastSeenAt = new Date().toISOString();
      await saveUsers(users);
    }
  });

  const response = NextResponse.redirect(
    // Everyone opens on the learner side; administrators switch to the admin
    // console with the "Switch to admin" button in the header.
    publicUrl("/home", request),
  );
  response.cookies.set(SESSION_COOKIE, session, sessionCookieOptions);
  return response;
}
