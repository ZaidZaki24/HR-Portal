import "server-only";
import { randomUUID } from "node:crypto";
import { readCollection, writeCollection } from "@/lib/store";

/* ==================================================================== *
 * Request a measure (v2.0 M-05).
 *
 * A manager names skills for a report to measure; the report sees why on
 * Today. The request is logged and closes itself when a sitting writes a
 * level on every skill it named. Ascend's own record — the layer only ever
 * sees the sitting's evidence.
 * ==================================================================== */

export interface MeasureRequest {
  id: string;
  personId: string;
  managerId: string;
  managerName: string;
  skillIds: string[];
  note: string;
  createdAt: string;
  status: "open" | "closed";
  /** Skills measured since the request, by the sitting that measured them. */
  measured: Record<string, string>;
  closedAt?: string;
}

const FILE = "measure-requests.json";
let chain: Promise<unknown> = Promise.resolve();
const locked = <T>(fn: () => Promise<T>) => {
  const run = chain.catch(() => {}).then(fn);
  chain = run;
  return run;
};

export const listMeasureRequests = () => readCollection<MeasureRequest[]>(FILE, () => []);

export function createMeasureRequest(input: { personId: string; managerId: string; managerName: string; skillIds: string[]; note: string }) {
  return locked(async () => {
    const all = await listMeasureRequests();
    const req: MeasureRequest = {
      id: `mr-${randomUUID().slice(0, 8)}`,
      ...input,
      note: input.note.trim().slice(0, 300),
      createdAt: new Date().toISOString(),
      status: "open",
      measured: {},
    };
    await writeCollection(FILE, [req, ...all]);
    return req;
  });
}

/** Called when a sitting closes with the skills it wrote a level for. */
export function closeMeasureRequests(personId: string, skillIds: string[], runId: string) {
  if (!skillIds.length) return Promise.resolve();
  return locked(async () => {
    const all = await listMeasureRequests();
    let changed = false;
    for (const r of all) {
      if (r.personId !== personId || r.status !== "open") continue;
      for (const id of skillIds) {
        if (r.skillIds.includes(id) && !r.measured[id]) {
          r.measured[id] = runId;
          changed = true;
        }
      }
      if (r.skillIds.every((id) => r.measured[id])) {
        r.status = "closed";
        r.closedAt = new Date().toISOString();
      }
    }
    if (changed) await writeCollection(FILE, all);
  });
}
