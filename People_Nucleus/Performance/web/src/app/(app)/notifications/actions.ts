"use server";

import { refresh } from "next/cache";

import { apiClient } from "@/lib/api/server";

/**
 * Mark one of the person's notifications read. The backend answers 404 for
 * anyone else's, so this needs no check of its own. Refreshes the page and
 * the header's unread count.
 */
export async function markRead(id: string): Promise<{ ok: boolean }> {
  try {
    const api = await apiClient();
    const { data } = await api.POST(
      "/api/v1/notifications/{notification_id}/read",
      {
        params: {
          path: { notification_id: id },
          header: { "idempotency-key": crypto.randomUUID() },
        },
      },
    );
    refresh();
    return { ok: Boolean(data) };
  } catch {
    return { ok: false };
  }
}

/** Development only: send yourself a sample, to try the screens before plan 3B. */
export async function sendSampleNotification(): Promise<void> {
  const api = await apiClient();
  await api.POST("/api/v1/dev/notifications", {
    params: { header: { "idempotency-key": crypto.randomUUID() } },
    body: {
      title: "Sample reminder",
      body: "A sample sent from the access check, to try this screen.",
    },
  });
  refresh();
}
