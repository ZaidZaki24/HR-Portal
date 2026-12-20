"""
Approval queue for agent actions that a human must authorise.

WHY THIS EXISTS. The screening agent decides from a model-generated fit score
whether to advance a candidate, email them an interview invite, or reject them.
Those are externally visible and effectively irreversible — you cannot un-send
an email to a job applicant.

That is the OWASP "Rule of Two" case, and this agent hits all three axes at
once: it reads untrusted input (a candidate-supplied CV), it holds sensitive
data (candidate PII), and it can change state and communicate externally. All
three together requires per-action human approval, and it is not theoretical
here — a prompt injection in an uploaded CV was demonstrated to move the score
the agent acts on.

So the agent still does the work: it screens, scores, and writes its reasoning.
It just stops short of the irreversible step and queues a request instead. A
recruiter sees the ACTUAL action — the real recipient, the real subject, the
real link, the score and the evidence behind it — not a paraphrase, and then
approves or rejects.

Stored through db.py so it lives in the same SQL Server as everything else.
"""
import logging
import uuid

from app.core import config
from app.db import facade as db
from app.core.utils import now_iso, from_dynamo, to_dynamo

log = logging.getLogger("moxiv.approvals")

PENDING = "PENDING"
APPROVED = "APPROVED"
REJECTED = "REJECTED"
EXPIRED = "EXPIRED"

# Action kinds an agent may request.
ADVANCE_AND_INVITE = "advance_and_invite"
REJECT_CANDIDATE = "reject_candidate"


def _table() -> str:
    return config.T_APPROVALS


def request(tenant_id: str, *, kind: str, agent_id: str, candidate_id: str,
            candidate_name: str, job_id: str, job_title: str,
            action: dict, rationale: str, score=None,
            evidence: dict | None = None) -> dict:
    """
    Queue an action for human authorisation.

    `action` must describe the effect in concrete, reviewable terms — the exact
    email address, the exact link, the exact stage change. A reviewer approving
    "advance this candidate" without seeing the recipient is rubber-stamping,
    which defeats the point of the gate.
    """
    rec = {
        "tenant_id": tenant_id,
        "approval_id": f"apr_{uuid.uuid4().hex[:24]}",
        "kind": kind,
        "status": PENDING,
        "agent_id": agent_id,
        "candidate_id": candidate_id,
        "candidate_name": candidate_name,
        "job_id": job_id,
        "job_title": job_title,
        "action": action or {},
        "rationale": rationale or "",
        "score": score,
        "evidence": evidence or {},
        "created_at": now_iso(),
        "decided_at": None,
        "decided_by": None,
        "decision_note": None,
    }
    db.put(_table(), to_dynamo(rec))
    log.info("approval queued: %s %s for %s (%s)",
             rec["approval_id"], kind, candidate_name, job_title)
    return rec


def list_for_tenant(tenant_id: str, status: str | None = PENDING) -> list[dict]:
    rows = [from_dynamo(r) for r in db.tenant_query(_table(), tenant_id)]
    if status:
        rows = [r for r in rows if r.get("status") == status]
    rows.sort(key=lambda r: r.get("created_at") or "", reverse=True)
    return rows


def get(tenant_id: str, approval_id: str) -> dict | None:
    return from_dynamo(db.tenant_get(_table(), tenant_id, "approval_id", approval_id))


def pending_for_candidate(tenant_id: str, candidate_id: str, kind: str) -> dict | None:
    """
    Existing open request for the same candidate and action.

    The agent ticks every 60 seconds against the same candidate list, so without
    this it would file a duplicate request on every pass and bury the reviewer.
    """
    for r in list_for_tenant(tenant_id, PENDING):
        if r.get("candidate_id") == candidate_id and r.get("kind") == kind:
            return r
    return None


def decide(tenant_id: str, approval_id: str, *, approve: bool,
           decided_by: str, note: str = "") -> dict:
    """
    Record a decision. Returns the updated record.

    Only the recording happens here — carrying the action out is the caller's
    job, because the effect (send email, change stage) belongs with the code
    that owns it. A decision is written before the effect runs so a crash
    mid-action leaves an auditable record rather than a silent retry.
    """
    rec = get(tenant_id, approval_id)
    if not rec:
        raise ValueError("approval not found")
    if rec.get("status") != PENDING:
        raise ValueError(f"already {rec.get('status', '').lower()}")

    rec["status"] = APPROVED if approve else REJECTED
    rec["decided_at"] = now_iso()
    rec["decided_by"] = decided_by
    rec["decision_note"] = note
    db.put(_table(), to_dynamo(rec))
    log.info("approval %s %s by %s", approval_id, rec["status"], decided_by)
    return rec
