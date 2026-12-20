"""
The HR dashboard (Talent Acquisition → Dashboard), from live data only.

Every figure is counted from real requisitions, candidates and resignations
(it used to show invented numbers). With no data yet, everything reads zero
and the page says so. Filters: a year (when the requisition was raised / the
person applied) and a division.
"""
from collections import Counter
from datetime import datetime, timezone

from app.core import config
from app.core.utils import from_dynamo
from app.db import facade as db
from app.modules.talent_acquisition import pipeline as ta_pipeline
from app.modules.talent_acquisition import vacancy

OPEN_REQ = {"PENDING_APPROVAL", "CHANGES_REQUESTED", "APPROVED", "POSTED"}
STAGES = [s["key"] for s in config.TA_PIPELINE_STAGES]
STAGE_LABELS = {s["key"]: s["label"] for s in config.TA_PIPELINE_STAGES}
STAGE_LABELS["HIRED"] = "Hired"
GENDER_LABELS = {"MALE": "Male", "FEMALE": "Female", "OTHER": "Other", "PREFER_NOT_TO_SAY": "Not said"}


def _dt(iso) -> datetime | None:
    try:
        d = datetime.fromisoformat(str(iso).replace("Z", "+00:00"))
        return d if d.tzinfo else d.replace(tzinfo=timezone.utc)
    except (TypeError, ValueError):
        return None


def _year(iso) -> int | None:
    d = _dt(iso)
    return d.year if d else None


def _rows(table: str, tenant_id: str) -> list[dict]:
    try:
        return [from_dynamo(r) for r in db.tenant_query(table, tenant_id)]
    except Exception:  # noqa: BLE001
        return []


def _split(counter: Counter, labels: dict | None = None) -> list[dict]:
    return [{"label": (labels or {}).get(k, k) or "Not set", "value": v}
            for k, v in counter.most_common() if v]


def dashboard(tenant_id: str, year: int | None = None, division: str = "",
              allowed_divisions: set | None = None) -> dict:
    reqs = _rows(config.T_REQUISITIONS, tenant_id)
    cands = _rows(config.T_CANDIDATES, tenant_id)
    resignations = _rows(config.T_RESIGNATIONS, tenant_id)
    # HRBP / TA: restrict every figure (and the division dropdown) to their own
    # division(s) before anything else is computed.
    if allowed_divisions is not None:
        allow = {d.strip() for d in allowed_divisions}
        reqs = [r for r in reqs if (r.get("division") or "").strip() in allow]
        resignations = [r for r in resignations if (r.get("division") or "").strip() in allow]
        _jobs = {r.get("job_id") for r in reqs if r.get("job_id")}
        cands = [c for c in cands if c.get("job_id") in _jobs]
    divisions = sorted({(r.get("division") or "").strip() for r in reqs if (r.get("division") or "").strip()})
    years = sorted({y for y in (_year(r.get("created_at")) for r in reqs + cands) if y}, reverse=True)
    year = int(year) if year else None
    div = (division or "").strip()

    req_by_job = {r.get("job_id"): r for r in reqs if r.get("job_id")}

    def req_in(r):
        return (not year or _year(r.get("created_at")) == year) and (not div or (r.get("division") or "") == div)

    def cand_in(c):
        r = req_by_job.get(c.get("job_id")) or {}
        return (not year or _year(c.get("created_at")) == year) and (not div or (r.get("division") or "") == div)

    R = [r for r in reqs if req_in(r)]
    C = [c for c in cands if cand_in(c)]
    open_reqs = [r for r in R if (r.get("status") or "") in OPEN_REQ]
    hired = [c for c in C if (c.get("hiring_decision") or "") == "HIRED"]

    # Days from applying to the hiring decision, per hire.
    days = []
    by_month_tth: dict[str, list[int]] = {}
    for c in hired:
        a, d = _dt(c.get("created_at")), _dt(c.get("hiring_decision_at"))
        if a and d and d >= a:
            n = (d - a).days
            days.append(n)
            by_month_tth.setdefault(d.strftime("%Y-%m"), []).append(n)

    stages = Counter()
    for c in C:
        st = "HIRED" if (c.get("hiring_decision") or "") == "HIRED" else ta_pipeline.derive_stage(c)
        stages[st] += 1
    stage_rows = [{"key": k, "label": STAGE_LABELS.get(k, k), "value": stages.get(k, 0)}
                  for k in [*STAGES, "HIRED"]]

    vac_types, vac_reasons = Counter(), Counter()
    for r in open_reqs:
        v = vacancy.describe(r)
        vac_types[v["vacancy_type_label"]] += 1
        if v["replacement_reason_label"]:
            vac_reasons[v["replacement_reason_label"]] += 1

    sources, sources_hired = Counter(), Counter()
    for c in C:
        s = (c.get("source") or "Not recorded").strip() or "Not recorded"
        sources[s] += 1
        if (c.get("hiring_decision") or "") == "HIRED":
            sources_hired[s] += 1

    months: dict[str, dict] = {}
    for c in C:
        d = _dt(c.get("created_at"))
        if d:
            months.setdefault(d.strftime("%Y-%m"), {"applied": 0, "hired": 0})["applied"] += 1
    for c in hired:
        d = _dt(c.get("hiring_decision_at"))
        if d:
            months.setdefault(d.strftime("%Y-%m"), {"applied": 0, "hired": 0})["hired"] += 1
    trend = [{"month": m, **v, "days_to_hire": (round(sum(by_month_tth[m]) / len(by_month_tth[m]))
                                                if by_month_tth.get(m) else None)}
             for m, v in sorted(months.items())][-12:]

    res = [x for x in resignations if not year or _year(x.get("created_at") or x.get("submitted_at")) == year]
    return {
        "filters": {"year": year, "division": div, "years": years, "divisions": divisions},
        "has_data": bool(reqs or cands),
        "kpis": {
            "open_requisitions": len(open_reqs),
            "open_positions": sum(vacancy.describe(r)["people_to_hire"] for r in open_reqs),
            "live_jobs": sum(1 for r in R if (r.get("status") or "") == "POSTED"),
            "awaiting_approval": sum(1 for r in R if (r.get("status") or "") in ("PENDING_APPROVAL", "CHANGES_REQUESTED")),
            "applicants": len(C),
            "in_process": sum(1 for c in C if ta_pipeline.derive_stage(c) not in ("APPLIED", "REJECTED")
                              and (c.get("hiring_decision") or "") not in ("HIRED", "REJECTED")),
            "hired": len(hired),
            "avg_days_to_hire": round(sum(days) / len(days)) if days else None,
            "resignations": len(res),
        },
        "stages": stage_rows,
        "open_by_division": _split(Counter((r.get("division") or "Not set") for r in open_reqs)),
        "open_by_grade": _split(Counter((r.get("grade") or "Not set") for r in open_reqs)),
        "vacancy_types": _split(vac_types),
        "replacement_reasons": _split(vac_reasons),
        "sources": [{"label": k, "value": v, "hired": sources_hired.get(k, 0)} for k, v in sources.most_common()],
        "internal_external": _split(Counter("Internal" if (c.get("applicant_type") == "INTERNAL" or c.get("is_internal")
                                                           or c.get("source") == "Internal Marketplace") else "External"
                                            for c in C)),
        "gender": _split(Counter((c.get("gender") or "").upper() or "PREFER_NOT_TO_SAY" for c in C), GENDER_LABELS),
        "decisions": _split(Counter(c.get("hiring_decision") for c in C if c.get("hiring_decision")),
                            {"HIRED": "Hired", "LATER": "Keep for later", "REJECTED": "Not selected"}),
        "trend": trend,
    }
