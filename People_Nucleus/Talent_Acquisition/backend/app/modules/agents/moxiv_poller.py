"""
Moxiv result poller.

Moxiv can post a webhook, but nothing outside this cluster can reach us —
the same transit firewall that stops Culture Quotient — so results are pulled
instead. Their own advice is that polling is the reliable path; their webhook
gives up after three attempts.

Matching is exact: we register our candidate_id as Moxiv's `external_ref`, so
a result names the candidate it belongs to rather than being matched on email.

The watermark is the newest `evaluated_at` already ingested, stored on the
agent record. Each tick asks only for interviews evaluated since then, so a
long-running system re-reads nothing. The watermark is deliberately rewound by
a minute on each pass: two interviews finishing in the same second would
otherwise let the second one fall through the gap.
"""
import logging
from datetime import datetime, timedelta, timezone

from app.core import config
from app.db import facade as db
from app.core.utils import now_iso, from_dynamo
from app.modules.agents.base import BaseAgent
from app.modules.agents import store
from app.modules.talent_acquisition import moxiv

log = logging.getLogger("moxiv.agents.moxiv_poller")

OVERLAP_MINUTES = 1
_warned_unconfigured = False


class MoxivPollerAgent(BaseAgent):
    kind = "moxiv_poller"

    def tick(self) -> dict:
        tenant = self.tenant_id
        batch = int(self.config.get("batch_size", config.MOXIV_POLL_BATCH))
        summary = {"completed_in_moxiv": 0, "ingested": 0, "unmatched": 0,
                   "already_had": 0, "failed_eval": 0, "status_updates": 0,
                   "actions": 0}

        if not moxiv.configured():
            # Say it once, where people look (Agent Monitoring): without the
            # Moxiv URL and API key no result can ever be pulled, and silence
            # here looks exactly like "no interviews finished yet".
            global _warned_unconfigured
            if not _warned_unconfigured:
                _warned_unconfigured = True
                self.log("warning", "Moxiv is not configured (MOXIV_API_BASE / MOXIV_API_KEY): "
                         "AI interview results cannot be pulled.", level="error")
            return summary

        since = str(self.config.get("evaluated_since") or "")

        # 1) Mirror live status for interviews still in flight. We ask Moxiv only
        #    for the active statuses — not the whole history — so this pass stays
        #    bounded by how many interviews are open *right now*, never by lifetime
        #    volume. (The terminal COMPLETED / EVAL_FAILED statuses are written by
        #    the ingestion pass below via store_result, so they aren't needed
        #    here.) A failure here only skips one status refresh — the next tick
        #    catches up — so it must not abort result ingestion.
        try:
            active = moxiv.list_interviews(
                {"status": "REGISTERED,IN_PROGRESS,EVALUATING,ABANDONED"})
            self._sync_statuses(tenant, active, summary)
        except moxiv.MoxivError as exc:
            log.warning("Moxiv status poll failed: %s", exc.detail)

        # 2) Ingest newly-finished results. The watermark (evaluated_since) makes
        #    Moxiv return only interviews evaluated since the last tick, so this
        #    call is bounded per tick instead of returning the whole history.
        try:
            rows = moxiv.completed_since(since)
        except moxiv.MoxivError as exc:
            log.warning("Moxiv result poll failed: %s", exc.detail)
            self.log("error", f"Could not reach Moxiv: {exc.detail}", level="error")
            summary["actions"] += 1
            return summary

        rows = [r for r in rows if str(r.get("evaluated_at") or "") > since]
        summary["completed_in_moxiv"] = len(rows)
        rows.sort(key=lambda r: str(r.get("evaluated_at") or ""))

        newest = since
        for row in rows[:batch]:
            try:
                self._ingest_one(tenant, row, summary)
            except Exception as exc:  # noqa: BLE001 — one row can't stop the tick
                log.exception("Moxiv poll: row failed (%s)", row.get("interview_id"))
                self.log("error",
                         f"Moxiv result for {row.get('external_ref') or row.get('interview_id')} "
                         f"could not be ingested: {exc}", level="error")
                summary["actions"] += 1
            stamp = str(row.get("evaluated_at") or "")
            if stamp > newest:
                newest = stamp

        if newest and newest != since:
            self._remember(newest)

        # 3) Scoring failures. Moxiv only sets evaluated_at on a SUCCESSFUL
        #    evaluation, so an interview that went straight to EVAL_FAILED is
        #    never returned by the evaluated_since query above. Ask for them
        #    directly and mark any candidate that has not been told yet.
        try:
            for row in moxiv.list_interviews({"status": "EVAL_FAILED"}):
                cid = str(row.get("external_ref") or "")
                cand = from_dynamo(db.tenant_get(config.T_CANDIDATES, tenant,
                                                 "candidate_id", cid)) if cid else None
                if cand and cand.get("moxiv_status") not in ("EVAL_FAILED", "COMPLETED"):
                    self._ingest_one(tenant, row, summary)
        except moxiv.MoxivError as exc:
            log.warning("Moxiv EVAL_FAILED poll failed: %s", exc.detail)
        return summary

    def _find_candidate(self, tenant: str, cid: str, iid: str, email: str) -> dict | None:
        """The candidate a Moxiv result belongs to.

        Normally exact: our candidate_id is Moxiv's external_ref. If that row is
        gone or the ref is empty, fall back to the candidate already linked to
        this interview id, then to the one candidate with this email who was
        sent to Moxiv. Anything still unmatched is kept (see _ingest_one).
        """
        if cid:
            cand = from_dynamo(db.tenant_get(config.T_CANDIDATES, tenant, "candidate_id", cid))
            if cand:
                return cand
        rows = [from_dynamo(c) for c in db.tenant_query(config.T_CANDIDATES, tenant)]
        if iid:
            for c in rows:
                if c.get("moxiv_interview_id") == iid:
                    return c
        email = (email or "").strip().lower()
        if email:
            invited = [c for c in rows if (c.get("email") or "").lower() == email
                       and (c.get("moxiv_interview_id") or c.get("moxiv_status"))]
            if len(invited) == 1:
                return invited[0]
        return None

    def _sync_statuses(self, tenant: str, rows: list, summary: dict) -> None:
        """Mirror each interview's live status onto its candidate."""
        for row in rows:
            cid = str(row.get("external_ref") or "")
            status = str(row.get("status") or "")
            if not cid or not status:
                continue
            cand = from_dynamo(db.tenant_get(config.T_CANDIDATES, tenant,
                                             "candidate_id", cid))
            # Never walk a finished interview backwards: a stale list entry
            # must not turn a stored result into "In interview" again.
            if not cand or cand.get("moxiv_status") in ("COMPLETED", status):
                continue
            patch = {"moxiv_status": status,
                     "moxiv_progress": row.get("progress") or "",
                     "moxiv_status_at": now_iso()}
            moxiv._patch(tenant, cid, patch)
            summary["status_updates"] = summary.get("status_updates", 0) + 1

    def _remember(self, newest: str) -> None:
        """Move the watermark, minus a minute of overlap."""
        try:
            dt = datetime.fromisoformat(newest.replace("Z", "+00:00"))
            rewound = (dt - timedelta(minutes=OVERLAP_MINUTES)).astimezone(
                timezone.utc).isoformat().replace("+00:00", "Z")
        except Exception:  # noqa: BLE001 — an unparseable stamp is not worth a crash
            rewound = newest
        store.update_config(self.tenant_id, self.agent_id, {"evaluated_since": rewound})

    def _ingest_one(self, tenant: str, row: dict, summary: dict) -> None:
        iid = str(row.get("interview_id") or "")
        cid = str(row.get("external_ref") or "")
        status = str(row.get("status") or "")
        cand = self._find_candidate(tenant, cid, iid, str(row.get("candidate_email") or ""))
        if cand:
            cid = cand["candidate_id"]

        if status == "EVAL_FAILED":
            # Moxiv could not score it. Say so on the candidate rather than
            # leaving the tab looking like the interview never happened.
            summary["failed_eval"] += 1
            try:   # keep Moxiv's error and what was captured, in our database
                moxiv.save_full_report(tenant, cid if cand else "", moxiv.report(iid),
                                       source="poll-eval-failed")
            except Exception as exc:  # noqa: BLE001
                log.warning("Moxiv failed-evaluation report %s not saved: %s", iid, exc)
            if cand:
                moxiv._patch(tenant, cid, {"moxiv_status": "EVAL_FAILED",
                                           "moxiv_fetched_at": now_iso()})
                self.log("warning",
                         f"Moxiv could not evaluate interview {iid} — needs a re-run.",
                         level="warning",
                         entity={"type": "candidate", "id": cid})
                summary["actions"] += 1
            return

        if not cand:
            # No candidate to attach it to (deleted, or never came through
            # Nucleus). Keep the full result anyway: the watermark moves past
            # it, so dropping it here would lose it for good.
            summary["unmatched"] += 1
            summary["actions"] += 1
            try:
                moxiv.save_full_report(tenant, "", moxiv.report(iid), source="poll-unmatched")
                kept = "saved to MoxivResults as unmatched"
            except Exception as exc:  # noqa: BLE001
                log.warning("Moxiv unmatched result %s not saved: %s", iid, exc)
                kept = "could not be saved"
            self.log("unmatched",
                     f"Moxiv result {iid} ({row.get('candidate_email') or 'no email'}) has no "
                     f"matching candidate; {kept}.", level="warning")
            return
        if cand.get("moxiv_status") == "COMPLETED" and cand.get("moxiv_interview_id") == iid:
            summary["already_had"] += 1
            # Results stored before the full report was kept: copy it now.
            if not db.tenant_get(config.T_MOXIV_RESULTS, tenant, "interview_id", iid):
                try:
                    moxiv.save_full_report(tenant, cid, moxiv.report(iid), source="backfill")
                except Exception as exc:  # noqa: BLE001
                    log.warning("Moxiv backfill of %s failed: %s", iid, exc)
            return

        report = moxiv.report(iid)
        res = moxiv.store_result(tenant, cid, report, source="poll")
        if cand.get("moxiv_interview_id") != iid:
            db.update(config.T_CANDIDATES, {"tenant_id": tenant, "candidate_id": cid},
                      "SET moxiv_interview_id = :i", {":i": iid})

        summary["ingested"] += 1
        summary["actions"] += 1
        score = row.get("overall_score")
        self.log("ingested",
                 f"Pulled {cand.get('name') or cid}'s AI interview result — "
                 f"{score if score is not None else '?'} / {res.get('recommendation') or 'no verdict'}."
                 + (" Held for review." if res.get("hold") else ""),
                 level="warning" if res.get("hold") else "success",
                 entity={"type": "candidate", "id": cid,
                         "label": cand.get("name") or cand.get("email")})
