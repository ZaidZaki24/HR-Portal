import { NextResponse } from "next/server";
import { SESSION_COOKIE, sessionCookieOptions, signSession } from "@/lib/auth";
import { findUserByEmail, getUsers, lockUsers, saveUsers } from "@/lib/people";
import { verifyPassword } from "@/lib/passwords";
import { badJson, readJson } from "@/lib/server/request";
import { nucleusSignIn } from "@/lib/nucleus";

/** Learners may sign in with their work email alone when this is on. */
const learnerEmailSignIn = () => process.env.LEARNER_EMAIL_SIGNIN === "true";

/**
 * POST /api/auth — sign in.
 *
 * Learners: work email only, when LEARNER_EMAIL_SIGNIN is on — their
 * accounts come from the Microsoft directory and have no password. This
 * proves nothing about who is typing: anyone who knows a colleague's email
 * can sign in as them. Keep it for pilots; real use needs Microsoft sign-in.
 *
 * Administrators: email and password, always.
 */
export async function POST(request: Request) {
  const body = await readJson<{
    email?: string;
    password?: string;
  }>(request);
  if (!body) return badJson();
  const { email, password } = body;

  if (!email?.trim()) {
    return NextResponse.json({ error: "Enter your work email." }, { status: 400 });
  }

  const user = await findUserByEmail(email);
  if (!user || !user.active) {
    return NextResponse.json(
      { error: "We couldn't find an active account for that email. Use your Jazz work email." },
      { status: 401 },
    );
  }

  const emailOnly = user.role === "learner" && learnerEmailSignIn();
  if (!emailOnly) {
    // Anyone who is not an email-only learner needs a password, and is told so
    // rather than refused, so the form can ask for it.
    if (!password) {
      return NextResponse.json({ error: "Enter your password to continue.", needsPassword: true }, { status: 401 });
    }
    if (!user.passwordHash || !verifyPassword(password, user.passwordHash)) {
      return NextResponse.json({ error: "That password isn't right.", needsPassword: true }, { status: 401 });
    }
  }

  const token = await signSession({ sub: user.id, role: user.role, name: user.name });

  await lockUsers(async () => {
    const users = await getUsers();
    const record = users.find((u) => u.id === user.id);
    if (record) {
      record.lastSeenAt = new Date().toISOString();
      await saveUsers(users);
    }
  });

  const response = NextResponse.json({
    ok: true,
    user: { id: user.id, name: user.name, role: user.role },
    redirect: user.role === "admin" ? "/admin" : "/home",
  });
  response.cookies.set(SESSION_COOKIE, token, sessionCookieOptions);
  return response;
}

/** DELETE /api/auth — sign out of Ascend. Says where to go next: the Nucleus
 * sign-in page (a full sign out of Nucleus too), or Ascend's own sign-in when
 * the break-glass ASCEND_LOCAL_LOGIN is forced on. */
export async function DELETE() {
  const response = NextResponse.json({
    ok: true,
    redirect: process.env.ASCEND_LOCAL_LOGIN === "true" ? "/login" : nucleusSignIn(),
  });
  response.cookies.set(SESSION_COOKIE, "", { ...sessionCookieOptions, maxAge: 0 });
  return response;
}
