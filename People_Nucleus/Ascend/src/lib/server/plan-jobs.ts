import "server-only";
import { generatePlan } from "../agent";
import { mutateState } from "../store";
import type { PlannerInput } from "../planner";

/* ==================================================================== *
 * Authoring a plan, off the request.
 *
 * Writing six weeks of sequenced activities against a sub-skill diagnosis
 * takes about ninety seconds — it is the longest generation in the product,
 * and the cost is output tokens, so it does not come down by asking for less
 * thinking.
 *
 * Ninety seconds of blocking HTTP is the wrong shape for it. The candidate
 * gets an immediate response, a progress screen that says what is being
 * written, and the plan when it lands.
 *
 * In-process, like the diagnostic jobs, and with the same caveat: a second
 * server instance would not see the job, and a restart mid-build leaves the
 * request marked building with nothing working on it. The API reports a
 * vanished job rather than spinning forever. The durable version is the Redis
 * queue the architecture already calls for.
 * ==================================================================== */

export interface PlanBuild {
  id: string;
  startedAt: number;
  status: "building" | "done" | "failed";
  /** What the build is doing now, for the progress screen. */
  stage?: "searching" | "writing";
  planId?: string;
  notice?: string;
  error?: string;
}

const builds = new Map<string, PlanBuild>();

export function planBuildFor(userId: string): PlanBuild | undefined {
  return builds.get(userId);
}

export function clearPlanBuild(userId: string): void {
  builds.delete(userId);
}

export function startPlanBuild(userId: string, input: PlannerInput): PlanBuild {
  const existing = builds.get(userId);
  if (existing?.status === "building") return existing;

  const build: PlanBuild = { id: input.id, startedAt: Date.now(), status: "building" };
  builds.set(userId, build);

  void (async () => {
    try {
      // First the best material on the web for the skills this plan covers,
      // then the plan, written from the catalogue that now includes it.
      builds.set(userId, { ...build, stage: "searching" });
      const { findWebContent } = await import("./plan-content");
      const web = await findWebContent(input).catch((e) => {
        console.error("[plan] web search failed:", e instanceof Error ? e.message : e);
        return { added: [], searched: 0, notice: undefined };
      });
      if (web.added.length) input = { ...input, resources: [...input.resources, ...web.added] };
      console.log(`[plan] web search: ${web.added.length} items for ${web.searched} skills${web.notice ? ` (${web.notice})` : ""}`);
      builds.set(userId, { ...build, stage: "writing" });

      const { plan, notice } = await generatePlan(input);

      await mutateState(userId, (s) => {
        // Only one plan is active; earlier ones stay readable.
        for (const previous of s.plans) {
          if (previous.status === "active") previous.status = "archived";
        }
        s.plans.unshift(plan);
        s.activePlanId = plan.id;
        s.profile.preferences = input.intake.preferredModalities;
        s.profile.defaultMinutesPerDay = input.intake.minutesPerDay;
      });

      builds.set(userId, { ...build, status: "done", planId: plan.id, notice });
    } catch (error) {
      console.error("[plan] build failed:", error);
      builds.set(userId, {
        ...build,
        status: "failed",
        error: error instanceof Error ? error.message : "Your plan could not be built.",
      });
    }
  })();

  return build;
}
