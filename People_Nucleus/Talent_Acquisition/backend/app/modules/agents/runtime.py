"""
Moxiv Enterprise — autonomous agent runtime.

A standalone long-running process (run it like the worker, in its own shell):

    python agent_runtime.py

It wakes every AGENT_POLL_SECONDS, and for every enabled agent whose interval has
elapsed since its last run, it runs one tick. Each tick is self-contained and
records its own metrics + activity (see agents_base.BaseAgent.run_once), so this
loop stays dumb: discover -> is it due? -> run_once -> repeat.

The same `build_agent` factory is used by the API's "Run now" endpoint, so a
manual trigger and an autonomous trigger execute identical code.
"""
import logging
import time
from datetime import datetime, timezone

from dotenv import load_dotenv

load_dotenv()

from app.core import config
from app.db import facade as db
from app.modules.agents import store as store
from app.modules.agents.screening import ScreeningRankingAgent
from app.modules.agents.shortlist import ShortlistAgent
from app.modules.agents.round_one import RoundOneAgent
from app.modules.agents.interview import InterviewAgent
from app.modules.agents.requisition import RequisitionAgent
from app.modules.agents.job_posting import JobPostingAgent
from app.modules.agents.cq_inbox import CQInboxAgent
from app.modules.agents.cq_poller import CQPollerAgent
from app.modules.agents.moxiv_poller import MoxivPollerAgent
from app.modules.agents.skills_inference import SkillsInferenceAgent
from app.modules.agents.marketplace_match import MarketplaceMatchAgent
from app.modules.agents.career_pathing import CareerPathingAgent

logging.basicConfig(level=logging.INFO,
                    format="%(asctime)s [%(levelname)s] %(name)s | %(message)s")
log = logging.getLogger("moxiv.agents.runtime")

# kind -> agent class
REGISTRY = {
    store.KIND_SCREENING_RANKING: ScreeningRankingAgent,
    store.KIND_SHORTLIST: ShortlistAgent,
    store.KIND_ROUND_ONE: RoundOneAgent,
    store.KIND_INTERVIEW: InterviewAgent,
    store.KIND_REQUISITION: RequisitionAgent,
    store.KIND_JOB_POSTING: JobPostingAgent,
    store.KIND_CQ_INBOX: CQInboxAgent,
    store.KIND_CQ_POLLER: CQPollerAgent,
    store.KIND_MOXIV_POLLER: MoxivPollerAgent,
    store.KIND_SKILLS_INFERENCE: SkillsInferenceAgent,
    store.KIND_MARKETPLACE_MATCH: MarketplaceMatchAgent,
    store.KIND_CAREER_PATHING: CareerPathingAgent,
}


def build_agent(record: dict):
    """Instantiate the right agent class for a stored record, or None if unknown."""
    cls = REGISTRY.get(record.get("kind"))
    if not cls:
        log.warning("no agent class for kind=%s", record.get("kind"))
        return None
    return cls(record)


def run_agent_once(tenant_id: str, agent_id: str) -> dict:
    """Run a single tick for one agent by id. Used by the API's Run-now."""
    record = store.get_agent(tenant_id, agent_id)
    if not record:
        raise ValueError("agent not found")
    agent = build_agent(record)
    if not agent:
        raise ValueError(f"unknown agent kind: {record.get('kind')}")
    return agent.run_once()


def _seconds_since(iso_ts: str | None) -> float:
    if not iso_ts:
        return float("inf")
    try:
        then = datetime.fromisoformat(iso_ts)
        if then.tzinfo is None:
            then = then.replace(tzinfo=timezone.utc)
        return (datetime.now(timezone.utc) - then).total_seconds()
    except ValueError:
        return float("inf")


def _all_agent_records() -> list[dict]:
    """Every agent across every tenant (this loop is the platform scheduler)."""
    from app.core.utils import from_dynamo
    # Also ensure the demo tenant always has its defaults seeded so a fresh
    # environment starts producing activity without any manual step.
    try:
        store.ensure_defaults("tenant_demo")
    except Exception as exc:  # noqa: BLE001
        log.warning("ensure_defaults failed: %s", exc)
    return [from_dynamo(a) for a in db.scan_all(config.T_AGENTS)]


def run():
    log.info("agent runtime started; poll=%ss", config.AGENT_POLL_SECONDS)
    while True:
        # Daily copy of Jazz HR data (iHRMS / opd-claim / Enable) — starts once a
        # day after HR_SYNC_HOUR_PKT, in its own thread; one worker wins the claim.
        try:
            from app.modules.hr_sync import service as hr_sync
            hr_sync.maybe_run_scheduled()
        except Exception as exc:  # noqa: BLE001 - never stop the agents over it
            log.warning("hr sync scheduler: %s", exc)
        try:
            for record in _all_agent_records():
                if not record.get("enabled"):
                    continue
                interval = int((record.get("config") or {}).get(
                    "interval_seconds", config.AGENT_TICK_SECONDS))
                if _seconds_since(record.get("last_run_at")) < interval:
                    continue
                tenant_id, agent_id = record["tenant_id"], record["agent_id"]
                log.info("running %s / %s", tenant_id, agent_id)
                try:
                    summary = run_agent_once(tenant_id, agent_id)
                    log.info("  -> %s", {k: v for k, v in summary.items()
                                         if k not in ("error",) and v})
                except Exception as exc:  # noqa: BLE001
                    log.exception("agent %s failed: %s", agent_id, exc)
        except Exception as exc:  # noqa: BLE001 - the loop must never die
            log.exception("runtime loop error: %s", exc)
        time.sleep(config.AGENT_POLL_SECONDS)


if __name__ == "__main__":
    run()
