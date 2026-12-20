"use server";

import { refresh } from "next/cache";

import { apiClient } from "@/lib/api/server";
import type {
  CalibrationDistribution,
  CostRow,
  RatingCode,
} from "@/lib/calibration";
import type { ReasonCode } from "@/lib/ratings";

/**
 * The calibration room's calls (plan R3-2B). The preview and the pool's cost
 * are reads with a body: they keep nothing. Saving sends every change at
 * once, each with its reason, with an Idempotency-Key (T-14); the backend
 * makes all of them or none.
 */

type Group = { year: number; group: string; department: string | null };

/** "Saved 2 changes." or, for the CPO, "Proposed 1 change: ..." (A-314). */
function savedText(data: { saved: number; proposed: number }): string {
  const changes = (n: number) => (n === 1 ? "1 change" : `${n} changes`);
  const made = data.saved - data.proposed;
  const parts: string[] = [];
  if (made) parts.push(`Saved ${changes(made)}.`);
  if (data.proposed) {
    parts.push(
      `Proposed ${changes(data.proposed)}: the unit's CXO agrees or not; where they do not, the Group CEO rules.`,
    );
  }
  return parts.join(" ") || "Nothing to save.";
}

const UNREACHABLE =
  "The service is not responding. Try again in a few minutes.";

function words(error: unknown, fallback: string): string {
  const problem = error as
    { detail?: string | null; title?: string } | undefined;
  return problem?.detail || problem?.title || fallback;
}

export type PreviewResult =
  | { ok: true; distribution: CalibrationDistribution }
  | { ok: false; message: string };

/** The group's distribution with the changes not yet saved. */
export async function previewCalibration(
  target: Group,
  changes: Record<string, RatingCode>,
): Promise<PreviewResult> {
  try {
    const api = await apiClient();
    const { data, error } = await api.POST(
      "/api/v1/ratings/{plan_year}/calibration/preview",
      {
        params: { path: { plan_year: target.year } },
        body: {
          group: target.group,
          department: target.department,
          changes,
        },
      },
    );
    if (!data) {
      return { ok: false, message: words(error, "The preview failed.") };
    }
    return { ok: true, distribution: data };
  } catch {
    return { ok: false, message: UNREACHABLE };
  }
}

export type CostResult =
  | { ok: true; rows: CostRow[]; note: string }
  | { ok: false; message: string | null }; // null: not the caller's to see

/** What the bonus would cost with the changes, an estimate (R3-3B). */
export async function costOfChanges(
  year: number,
  scope: { unitRef: string | null; department: string | null },
  changes: Record<string, RatingCode>,
): Promise<CostResult> {
  try {
    const api = await apiClient();
    const { data, error, response } = await api.POST(
      "/api/v1/pay/bonus/{plan_year}/pool/cost",
      {
        params: { path: { plan_year: year } },
        body: {
          ratings: changes,
          unit_ref: scope.unitRef,
          department: scope.department,
        },
      },
    );
    if (data) return { ok: true, rows: data.rows, note: data.note };
    if (response.status === 403 || response.status === 404) {
      return { ok: false, message: null };
    }
    if ((error as { code?: string } | undefined)?.code === "no_snapshot") {
      return {
        ok: false,
        message: `The bonus cost of these changes shows once Rewards has taken the ${year} bonus eligibility snapshot.`,
      };
    }
    return {
      ok: false,
      message: words(error, "The cost could not be worked out."),
    };
  } catch {
    return { ok: false, message: UNREACHABLE };
  }
}

export type SaveResult = {
  ok: boolean;
  message: string;
  /** Messages by person, from the refused change's index. */
  errors: Record<string, string>;
};

/** Every change at once, each with its reason; or none of them. */
export async function saveCalibration(
  target: Group,
  changes: {
    person_ref: string;
    code: RatingCode;
    reason_code: ReasonCode;
    reason: string;
  }[],
): Promise<SaveResult> {
  try {
    const api = await apiClient();
    const { data, error } = await api.POST(
      "/api/v1/ratings/{plan_year}/calibration/changes",
      {
        params: {
          path: { plan_year: target.year },
          header: { "idempotency-key": crypto.randomUUID() },
        },
        body: {
          group: target.group,
          department: target.department,
          changes,
        },
      },
    );
    if (data) {
      refresh();
      return { ok: true, message: savedText(data), errors: {} };
    }
    const problem = error as
      { errors?: { field: string; message: string }[] } | undefined;
    const errors: Record<string, string> = {};
    for (const item of problem?.errors ?? []) {
      const index = /^changes\.(\d+)/.exec(item.field)?.[1];
      const change = index === undefined ? undefined : changes[Number(index)];
      if (change) errors[change.person_ref] = item.message;
    }
    return {
      ok: false,
      message: words(error, "Nothing was saved."),
      errors,
    };
  } catch {
    return { ok: false, message: UNREACHABLE, errors: {} };
  }
}
