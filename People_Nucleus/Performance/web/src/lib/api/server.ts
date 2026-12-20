import "server-only";

import createClient from "openapi-fetch";
import { cookies } from "next/headers";
import { notFound } from "next/navigation";

import type { paths } from "./schema";

/** Cookie holding the person a developer is acting as (dev sign-in only). */
export const DEV_PERSON_COOKIE = "perf_dev_person";

/**
 * Typed client for the backend API, for Server Components and Server Actions.
 *
 * Types come from the backend's OpenAPI description (`npm run api:generate`);
 * never write them by hand. API_BASE_URL is read at request time, so one build
 * can run in every environment. Until Microsoft sign-in exists (Proposal B),
 * the person chosen in the dev person switcher is forwarded as X-Dev-Person;
 * the backend decides whether to accept it.
 */
export async function apiClient() {
  const baseUrl = process.env.API_BASE_URL ?? "http://localhost:8000";
  const person = (await cookies()).get(DEV_PERSON_COOKIE)?.value;
  return createClient<paths>({
    baseUrl,
    cache: "no-store",
    headers: person ? { "X-Dev-Person": person } : {},
  });
}

/**
 * The record a detail page is about. A 404 is "not found", and so is a 403
 * (the API does not say whether a record it hides exists) and a 422 (an id
 * in the address that no record could have); any other failure is thrown, so
 * the page's error boundary offers a retry instead of telling the person the
 * page does not exist.
 */
export function found<T>(result: { data?: T; response: Response }): T {
  if (result.data !== undefined) return result.data;
  const { status } = result.response;
  if (status === 404 || status === 403 || status === 422) notFound();
  throw new Error(`The API answered ${status}.`);
}

/**
 * One call to an endpoint whose path the backend itself named (a voice
 * assistant's confirmation card, A-87): same base address and sign-in as
 * `apiClient`, so it acts as the signed-in person and nobody else.
 */
export async function apiRequest(
  method: "POST" | "PUT" | "PATCH",
  path: string,
  body: unknown,
  headers: Record<string, string>,
  timeoutMs?: number,
): Promise<{ ok: boolean; status: number; data: unknown }> {
  const baseUrl = process.env.API_BASE_URL ?? "http://localhost:8000";
  const person = (await cookies()).get(DEV_PERSON_COOKIE)?.value;
  const response = await fetch(`${baseUrl}/api/v1${path}`, {
    method,
    cache: "no-store",
    headers: {
      "Content-Type": "application/json",
      ...(person ? { "X-Dev-Person": person } : {}),
      ...headers,
    },
    body: JSON.stringify(body),
    ...(timeoutMs ? { signal: AbortSignal.timeout(timeoutMs) } : {}),
  });
  const data = await response.json().catch(() => null);
  return { ok: response.ok, status: response.status, data };
}
