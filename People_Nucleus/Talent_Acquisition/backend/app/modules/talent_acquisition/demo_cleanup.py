"""
Demo / test-data cleanup (admin-only).

A one-time housekeeping tool for a polluted demo tenant: keep only the roles the
admin names (e.g. "AI Engineer") and remove every OTHER job together with its
candidates and their interview artifacts, so leftover test jobs (VAPT scans,
"Rapid Test", SQL/XSS payload titles, …) and their applicants stop showing up in
the Jobs list, the Candidates list and the pipeline pickers.

Two-phase by design and never destructive by accident:
  - confirm=False (default) → a DRY RUN that only COUNTS what would be removed
    and lists the job titles, changing nothing.
  - confirm=True            → actually deletes, and only then.

It never touches the kept roles or their candidates. Matching is by job title
(case-insensitive, trimmed), so every job with a kept title is preserved.
"""
import logging

from app.core import config
from app.db import facade as db
from app.db import sql as _sql
from app.core.utils import from_dynamo

log = logging.getLogger("moxiv.ta.demo_cleanup")


def _norm(t) -> str:
    return (t or "").strip().lower()


def _del_key(table: str, rec: dict) -> dict:
    """Build the exact primary key for a record from the store's own key schema,
    so a delete never relies on a hand-written (and possibly wrong) key name."""
    pk_name, sk_name, _ = _sql.keys_of(table)
    key = {pk_name: rec.get(pk_name)}
    if sk_name:
        key[sk_name] = rec.get(sk_name)
    return key


def _recent_key(r: dict) -> str:
    return str(r.get("created_at") or r.get("updated_at") or r.get("posted_at") or "")


def plan_and_run(tenant_id: str, keep_titles: list[str], confirm: bool = False) -> dict:
    """Preview (or, with confirm=True, perform) the cleanup. Returns a summary of
    what will be / was removed — counts and job titles only, never candidate PII."""
    keep = {_norm(t) for t in (keep_titles or []) if _norm(t)}
    if not keep:
        raise ValueError("Name at least one role title to keep (e.g. 'AI Engineer').")

    jobs = [from_dynamo(j) for j in db.tenant_query(config.T_JOBS, tenant_id)]
    keep_jobs = [j for j in jobs if _norm(j.get("title")) in keep]
    del_jobs = [j for j in jobs if _norm(j.get("title")) not in keep]
    keep_job_ids = {j.get("job_id") for j in keep_jobs}
    del_job_ids = {j.get("job_id") for j in del_jobs}

    # A candidate is kept only if it belongs to a kept role; everyone else goes
    # (including orphans whose job no longer exists).
    cands = [from_dynamo(c) for c in db.tenant_query(config.T_CANDIDATES, tenant_id)]
    del_cands = [c for c in cands if c.get("job_id") not in keep_job_ids]
    del_cand_ids = {c.get("candidate_id") for c in del_cands}

    # Interviews (and their results / integrity rows) for those candidates/jobs.
    intvs = [from_dynamo(i) for i in db.tenant_query(config.T_INTERVIEWS, tenant_id)]
    del_intvs = [i for i in intvs
                 if i.get("candidate_id") in del_cand_ids or i.get("job_id") in del_job_ids]

    summary = {
        "confirmed": False,
        "keep_titles": sorted(keep),
        "keep_jobs": [{"job_id": j.get("job_id"), "title": j.get("title")} for j in keep_jobs],
        "keep_candidates": sum(1 for c in cands if c.get("job_id") in keep_job_ids),
        "delete_jobs": len(del_jobs),
        "delete_job_titles": sorted({(j.get("title") or "(untitled)") for j in del_jobs})[:60],
        "delete_candidates": len(del_cands),
        "delete_interviews": len(del_intvs),
    }
    if not confirm:
        return summary

    # ── execute: interviews first, then candidates, then the jobs ──────────────
    deleted = {"interviews": 0, "results": 0, "candidates": 0, "profiles": 0, "jobs": 0}
    for i in del_intvs:
        iid = i.get("interview_id")
        if not iid:
            continue
        try:
            db.delete(config.T_INTERVIEWS, {"tenant_id": tenant_id, "interview_id": iid})
            deleted["interviews"] += 1
        except Exception as exc:  # noqa: BLE001
            log.warning("delete interview %s: %s", iid, exc)
        for tbl, key in ((config.T_RESULTS, "results"), (config.T_INTEGRITY, "integrity")):
            try:
                db.delete(tbl, {"tenant_id": tenant_id, "interview_id": iid})
                if key == "results":
                    deleted["results"] += 1
            except Exception:  # noqa: BLE001 — may not exist
                pass

    for c in del_cands:
        cid = c.get("candidate_id")
        if not cid:
            continue
        try:
            db.delete(config.T_CANDIDATES, {"tenant_id": tenant_id, "candidate_id": cid})
            deleted["candidates"] += 1
        except Exception as exc:  # noqa: BLE001
            log.warning("delete candidate %s: %s", cid, exc)
        try:
            db.delete(config.T_PROFILES, {"tenant_id": tenant_id, "candidate_id": cid})
            deleted["profiles"] += 1
        except Exception:  # noqa: BLE001 — may have no profile
            pass

    for j in del_jobs:
        jid = j.get("job_id")
        if not jid:
            continue
        try:
            for e in db.query_prefix(config.T_COMPETENCIES, tenant_id, f"{jid}#"):
                db.delete(config.T_COMPETENCIES, {"tenant_id": tenant_id, "sk": e.get("sk")})
        except Exception:  # noqa: BLE001
            pass
        try:
            db.delete(config.T_PIPELINES, {"tenant_id": tenant_id, "job_id": jid})
        except Exception:  # noqa: BLE001
            pass
        try:
            db.delete(config.T_JOBS, {"tenant_id": tenant_id, "job_id": jid})
            deleted["jobs"] += 1
        except Exception as exc:  # noqa: BLE001
            log.warning("delete job %s: %s", jid, exc)

    log.info("demo cleanup on %s: %s", tenant_id, deleted)
    summary["confirmed"] = True
    summary["deleted"] = deleted
    return summary


# ── Full portal cleanup ──────────────────────────────────────────────────────
# Keep the named roles + their candidates (and everything tied to them), and
# trim every OTHER demo-content module to a single most-recent record. Tenant,
# user accounts, sign-in/sessions, audit, agent config and caches are NEVER
# touched — removing those would break access, not clean a demo.

# Stores scoped to the kept job(s) — keep only records tied to a kept job.
_JOB_SCOPED = [
    (config.T_COMPETENCIES, "Competencies", "sk_prefix"),   # sk = "<job_id>#..."
    (config.T_PIPELINES, "Pipelines", "job_id"),
]
# Stores scoped to the kept candidates — keep only records tied to a kept candidate.
_CAND_SCOPED = [
    (config.T_PROFILES, "Candidate profiles", "candidate_id"),
    (config.T_CQ_INBOX, "Culture Quotient entries", "candidate_id"),
]
# Stores scoped to the kept candidates' interviews.
_INTV_SCOPED = [
    (config.T_INTERVIEWS, "Interviews", "interview_id"),
    (config.T_RESULTS, "Interview results", "interview_id"),
    (config.T_INTEGRITY, "Integrity reports", "interview_id"),
    (config.T_MOXIV_RESULTS, "Moxiv results", "interview_or_candidate"),
]
# Other demo-content modules — keep ONE most-recent record each, delete the rest.
_KEEP_ONE = [
    (config.T_REQUISITIONS, "Requisitions", "requisition"),
    (config.T_RESIGNATIONS, "Resignations", None),
    (config.T_EMPLOYEES, "Marketplace employees", None),
    (config.T_OPPORTUNITIES, "Marketplace opportunities", None),
    (config.T_MKT_APPLICATIONS, "Marketplace applications", None),
    (config.T_REFERRALS, "Referrals", None),
    (config.T_ACTIVITY_LOGS, "Hiring activity logs", None),
    (config.T_APPROVALS, "Agent approvals", None),
]


def full_cleanup(tenant_id: str, keep_titles: list[str], confirm: bool = False) -> dict:
    """Preview (confirm=False) or perform (confirm=True) a whole-portal cleanup.
    Returns a per-module breakdown of counts — never candidate PII."""
    keep = {_norm(t) for t in (keep_titles or []) if _norm(t)}
    if not keep:
        raise ValueError("Name at least one role title to keep (e.g. 'AI Engineer').")

    jobs = [from_dynamo(j) for j in db.tenant_query(config.T_JOBS, tenant_id)]
    keep_jobs = [j for j in jobs if _norm(j.get("title")) in keep]
    keep_job_ids = {j.get("job_id") for j in keep_jobs}

    cands = [from_dynamo(c) for c in db.tenant_query(config.T_CANDIDATES, tenant_id)]
    keep_cands = [c for c in cands if c.get("job_id") in keep_job_ids]
    keep_cand_ids = {c.get("candidate_id") for c in keep_cands}
    keep_emails = {_norm(c.get("email")) for c in keep_cands if c.get("email")}
    keep_cnics = {c.get("cnic") for c in keep_cands if c.get("cnic")}
    del_cand_ids = {c.get("candidate_id") for c in cands if c.get("candidate_id") not in keep_cand_ids}

    intvs = [from_dynamo(i) for i in db.tenant_query(config.T_INTERVIEWS, tenant_id)]
    keep_intv_ids = {i.get("interview_id") for i in intvs if i.get("candidate_id") in keep_cand_ids}

    # (table, label, keep-predicate) for everything we query by tenant partition.
    plans: list[tuple] = []
    plans.append((config.T_JOBS, "Jobs", lambda r: _norm(r.get("title")) in keep))
    plans.append((config.T_CANDIDATES, "Candidates", lambda r: r.get("job_id") in keep_job_ids))
    plans.append((config.T_CANDIDATE_ACCOUNTS, "Candidate sign-in accounts",
                  lambda r: _norm(r.get("email")) in keep_emails or r.get("cnic") in keep_cnics))
    for tbl, label, how in _JOB_SCOPED:
        if how == "sk_prefix":
            plans.append((tbl, label, lambda r: any(str(r.get("sk", "")).startswith(f"{jid}#") for jid in keep_job_ids)))
        else:
            plans.append((tbl, label, lambda r, k=how: r.get(k) in keep_job_ids))
    for tbl, label, k in _CAND_SCOPED:
        plans.append((tbl, label, lambda r, k=k: r.get(k) in keep_cand_ids))
    for tbl, label, how in _INTV_SCOPED:
        if how == "interview_or_candidate":
            plans.append((tbl, label, lambda r: r.get("interview_id") in keep_intv_ids or r.get("candidate_id") in keep_cand_ids))
        else:
            plans.append((tbl, label, lambda r: r.get("interview_id") in keep_intv_ids))

    report: dict[str, dict] = {}
    for tbl, label, pred in plans:
        rows = [from_dynamo(r) for r in db.tenant_query(tbl, tenant_id)]
        dels = [r for r in rows if not pred(r)]
        report[label] = {"table": tbl, "total": len(rows), "keep": len(rows) - len(dels), "delete": len(dels), "_dels": dels}

    # Keep-one modules.
    for tbl, label, prefer in _KEEP_ONE:
        rows = [from_dynamo(r) for r in db.tenant_query(tbl, tenant_id)]
        if not rows:
            report[label] = {"table": tbl, "total": 0, "keep": 0, "delete": 0, "_dels": []}
            continue
        rows.sort(key=_recent_key, reverse=True)
        kept = None
        if prefer == "requisition":  # keep the kept role's requisition if there is one
            kept = next((r for r in rows if r.get("job_id") in keep_job_ids), None)
        if kept is None:
            kept = rows[0]
        dels = [r for r in rows if r is not kept]
        report[label] = {"table": tbl, "total": len(rows), "keep": len(rows) - len(dels), "delete": len(dels), "_dels": dels}

    # Communications are partitioned per candidate (pk = "<tenant>#<candidate>"),
    # so they are counted/removed per deleted candidate rather than by tenant scan.
    comms_del = 0
    for cid in del_cand_ids:
        try:
            comms_del += sum(1 for _ in db.partition_query(config.T_COMMS, f"{tenant_id}#{cid}"))
        except Exception:  # noqa: BLE001
            pass
    report["Candidate communications"] = {"table": config.T_COMMS, "total": None,
                                          "keep": None, "delete": comms_del, "_dels": "comms"}

    summary = {
        "confirmed": False,
        "keep_titles": sorted(keep),
        "keep_jobs": [{"job_id": j.get("job_id"), "title": j.get("title")} for j in keep_jobs],
        "keep_candidates": len(keep_cands),
        "modules": [{"module": k, "delete": v["delete"], "keep": v["keep"]} for k, v in report.items()],
        "delete_total": sum((v["delete"] or 0) for v in report.values()),
        "never_touched": ["Tenant & user accounts", "Sign-in / sessions", "Audit & login history",
                          "Agent configuration", "Caches"],
    }
    if not confirm:
        return summary

    # ── execute ───────────────────────────────────────────────────────────────
    deleted: dict[str, int] = {}
    for label, v in report.items():
        if v["_dels"] == "comms":
            continue
        n = 0
        for r in v["_dels"]:
            try:
                db.delete(v["table"], _del_key(v["table"], r))
                n += 1
            except Exception as exc:  # noqa: BLE001
                log.warning("cleanup delete in %s: %s", v["table"], exc)
        if n:
            deleted[label] = n
    cdel = 0
    for cid in del_cand_ids:
        try:
            for rec in db.partition_query(config.T_COMMS, f"{tenant_id}#{cid}"):
                r = from_dynamo(rec)
                db.delete(config.T_COMMS, {"pk": r.get("pk"), "ts": r.get("ts")})
                cdel += 1
        except Exception:  # noqa: BLE001
            pass
    if cdel:
        deleted["Candidate communications"] = cdel

    log.info("full portal cleanup on %s: %s", tenant_id, deleted)
    summary["confirmed"] = True
    summary["deleted"] = deleted
    return summary
