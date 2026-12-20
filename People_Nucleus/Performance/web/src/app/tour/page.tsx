import { connection } from "next/server";

import { TourWelcome } from "@/components/tour/tour-welcome";
import { apiClient } from "@/lib/api/server";

export const metadata = { title: "A guided tour of Nucleus" };

/**
 * The walkthrough's start (A-117), outside the signed-in shell, so it is the
 * first thing the link shows: no person to choose, no assistant over it.
 * Development only: the backend answers 404 unless dev sign-in is on and the
 * demo's file names the walkthrough's people.
 */
export default async function TourPage() {
  await connection();
  let tour;
  try {
    const api = await apiClient();
    ({ data: tour } = await api.GET("/api/v1/dev/tour"));
  } catch {
    tour = undefined;
  }
  return (
    <TourWelcome
      people={tour?.people ?? []}
      planYear={tour?.plan_year}
      available={tour !== undefined}
    />
  );
}
