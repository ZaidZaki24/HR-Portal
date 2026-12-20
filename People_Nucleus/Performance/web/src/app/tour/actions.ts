"use server";

import { actAs } from "@/app/actions";
import { apiClient } from "@/lib/api/server";
import type { TourState } from "@/lib/tour";

/**
 * Start the walkthrough (A-117): who it goes through, its draft KPI put back
 * as it was (so the change it runs can be shown again), and the viewer
 * signed in as the first person, the CEO. Development only: the backend
 * answers 404 unless dev sign-in is on and a walkthrough is set up.
 */
export async function startTour(
  sound: boolean,
): Promise<{ ok: true; state: TourState } | { ok: false; message: string }> {
  try {
    const api = await apiClient();
    const { data: tour } = await api.GET("/api/v1/dev/tour");
    const ceo = tour?.people.find((person) => person.key === "ceo");
    if (!tour || !ceo) {
      return { ok: false, message: "There is no walkthrough set up here." };
    }
    const { data: reset, error } = await api.POST("/api/v1/dev/tour/reset", {
      params: { header: { "idempotency-key": crypto.randomUUID() } },
      headers: { "X-Dev-Person": ceo.person_ref },
    });
    if (!reset) {
      const detail = (error as { detail?: string } | undefined)?.detail;
      return {
        ok: false,
        message: detail ?? "The walkthrough's KPI could not be put back.",
      };
    }
    await actAs(ceo.person_ref);
    return {
      ok: true,
      state: {
        step: 0,
        planYear: tour.plan_year,
        kpiId: reset.kpi_id,
        kpiName: reset.kpi_name,
        people: tour.people,
        sound,
      },
    };
  } catch {
    return { ok: false, message: "The portal could not be reached." };
  }
}
