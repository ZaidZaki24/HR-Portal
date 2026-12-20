"""
SUPER ADMIN (platform) module — god-mode, cross-tenant.

This is the ONLY module that reads across tenants (via db.scan_all). Everything
here is gated to role=super_admin in app.py. It surfaces:
  - a command-center overview across all tenants,
  - live interviews in progress everywhere,
  - global job / candidate / interview search,
  - the audit log,
  - system health (CloudWatch: ECS, SQS depth, Bedrock throttles).

Every super-admin action should be written to the audit log by the caller.
"""
import logging

import boto3
from boto3.dynamodb.conditions import Attr

from app.core import config
from app.db import facade as db
from app.core.utils import now_iso, from_dynamo, to_dynamo, new_id

log = logging.getLogger("moxiv.platform")
_cw = _sqs = None


def cloudwatch():
    global _cw
    if _cw is None:
        _cw = boto3.client("cloudwatch", region_name=config.AWS_REGION)
    return _cw


def sqs():
    global _sqs
    if _sqs is None:
        _sqs = boto3.client("sqs", region_name=config.SQS_REGION)
    return _sqs


# ── Command center ─────────────────────────────────────────────────────────
def overview() -> dict:
    tenants = db.scan_all(config.T_TENANTS)
    live = db.scan_all(config.T_INTERVIEWS, filter_expr=Attr("status").eq("IN_PROGRESS"))
    flagged = db.scan_all(config.T_INTEGRITY, filter_expr=Attr("flag_level").eq("HIGH"))
    return {
        "tenants_active": len([t for t in tenants if t.get("status", "active") == "active"]),
        "tenants_total": len(tenants),
        "live_interviews": len(live),
        "open_integrity_alerts": len(flagged),
        "queue": queue_depth(),
        "generated_at": now_iso(),
    }


def live_interviews(limit: int = 200) -> list[dict]:
    items = db.scan_all(config.T_INTERVIEWS,
                        filter_expr=Attr("status").eq("IN_PROGRESS"), limit=limit)
    return [from_dynamo(i) for i in items]


def all_jobs(limit: int = 500) -> list[dict]:
    return [from_dynamo(j) for j in db.scan_all(config.T_JOBS, limit=limit)]


def search_interviews(limit: int = 500) -> list[dict]:
    return [from_dynamo(i) for i in db.scan_all(config.T_RESULTS, limit=limit)]


def integrity_center(limit: int = 200) -> list[dict]:
    items = db.scan_all(config.T_INTEGRITY,
                        filter_expr=Attr("flag_level").eq("HIGH"), limit=limit)
    return [from_dynamo(i) for i in items]


# ── Audit log ──────────────────────────────────────────────────────────────
def write_audit(tenant_id: str, actor: str, action: str, target: str, meta: dict | None = None):
    ts = now_iso()
    item = {
        "tenant_id": tenant_id or "PLATFORM",
        "sk": f"{ts}#{new_id('evt')}",
        "actor": actor, "action": action, "target": target,
        "meta": meta or {}, "ts": ts,
    }
    db.put(config.T_AUDIT, to_dynamo(item))


def audit_log(limit: int = 500) -> list[dict]:
    items = db.scan_all(config.T_AUDIT, limit=limit)
    return sorted([from_dynamo(i) for i in items],
                  key=lambda x: x.get("ts", ""), reverse=True)


# ── System health (CloudWatch) ─────────────────────────────────────────────
def queue_depth() -> dict:
    try:
        attrs = sqs().get_queue_attributes(
            QueueUrl=config.SQS_QUEUE_URL,
            AttributeNames=["ApproximateNumberOfMessages",
                            "ApproximateNumberOfMessagesNotVisible"],
        )["Attributes"]
        return {"visible": int(attrs.get("ApproximateNumberOfMessages", 0)),
                "in_flight": int(attrs.get("ApproximateNumberOfMessagesNotVisible", 0))}
    except Exception as exc:  # noqa: BLE001
        log.warning("queue_depth failed: %s", exc)
        return {"visible": None, "in_flight": None}


def _metric(namespace, name, dims, stat="Average", minutes=15):
    from datetime import datetime, timedelta, timezone
    end = datetime.now(timezone.utc)
    try:
        resp = cloudwatch().get_metric_statistics(
            Namespace=namespace, MetricName=name, Dimensions=dims,
            StartTime=end - timedelta(minutes=minutes), EndTime=end,
            Period=300, Statistics=[stat])
        pts = sorted(resp.get("Datapoints", []), key=lambda p: p["Timestamp"])
        return pts[-1][stat] if pts else None
    except Exception as exc:  # noqa: BLE001
        log.warning("metric %s failed: %s", name, exc)
        return None


def system_health() -> dict:
    """Pull a few key CloudWatch metrics for the monitoring screen."""
    return {
        "ecs_app_cpu": _metric("AWS/ECS", "CPUUtilization",
                               [{"Name": "ClusterName", "Value": "moxiv-cluster"},
                                {"Name": "ServiceName", "Value": "moxiv-service"}]),
        "ecs_worker_cpu": _metric("AWS/ECS", "CPUUtilization",
                                  [{"Name": "ClusterName", "Value": "moxiv-cluster"},
                                   {"Name": "ServiceName", "Value": "moxiv-worker-service"}]),
        "queue": queue_depth(),
        "checked_at": now_iso(),
    }
