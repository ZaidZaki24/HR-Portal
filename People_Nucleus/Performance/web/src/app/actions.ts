"use server";

import { cookies, headers } from "next/headers";

import { DEV_PERSON_COOKIE } from "@/lib/api/server";

const PERSON_REF = /^[A-Za-z0-9_-]{1,64}$/;

/**
 * Act as another person (dev sign-in only). The backend checks the person
 * exists and refuses the header entirely unless dev sign-in is on, so this
 * cookie grants nothing by itself. Setting it re-renders the page.
 */
export async function actAs(personRef: string) {
  if (!PERSON_REF.test(personRef)) {
    return;
  }
  const jar = await cookies();
  jar.set(DEV_PERSON_COOKIE, personRef, {
    httpOnly: true,
    sameSite: "lax",
    path: "/",
    secure: await overHttps(),
  });
}

/**
 * Whether the request came over https (A-336): the test environment's route
 * ends TLS and says so in X-Forwarded-Proto. The cookie is then Secure; on a
 * developer's http://localhost (or a phone on the office network) it is not,
 * or the browser would drop it.
 */
async function overHttps(): Promise<boolean> {
  const proto = (await headers()).get("x-forwarded-proto") ?? "";
  return proto.split(",")[0].trim().toLowerCase() === "https";
}

export async function stopActing() {
  const jar = await cookies();
  jar.delete(DEV_PERSON_COOKIE);
}
