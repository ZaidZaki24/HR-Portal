"""
Single source of operational-store access.

Isolation rule: every tenant-scoped table has `tenant_id` in its partition key.
`tenant_scoped_*` helpers REQUIRE a tenant_id and refuse to run without one, so
no application code can accidentally read across tenants. The platform-admin
module uses the raw `table()` accessor deliberately for cross-tenant reads.
"""
import boto3

from app.core import config
from app.core.utils import from_dynamo

# The SQL backend implements this exact interface. Dispatch here rather than at
# 160 call sites, so switching stores is a config change and the application
# code never learns which database it is talking to.
_sql = None
if config.DB_BACKEND == "sql":
    from app.db import sql as _sql
elif config.DB_BACKEND in ("local", "sqlite"):
    # Local SQLite — same interface as the SQL backend, zero AWS/VPN.
    from app.db import sqlite_store as _sql
elif config.DB_BACKEND in ("postgres", "postgresql", "pg"):
    # Shared PostgreSQL — the multi-pod / HA backend. Same interface.
    from app.db import postgres_store as _sql


_dynamo = None


def resource():
    global _dynamo
    if _dynamo is None:
        _dynamo = boto3.resource("dynamodb", region_name=config.DYNAMODB_REGION)
    return _dynamo


def table(name: str):
    return resource().Table(name)


def _require_tenant(tenant_id: str):
    if not tenant_id or not str(tenant_id).strip():
        raise ValueError("tenant_id is required for this operation")


# ── Tenant-scoped helpers (the safe default everywhere) ────────────────────
def put(name: str, item: dict):
    if _sql:
        return _sql.put(name, item)
    table(name).put_item(Item=item)


def get(name: str, key: dict):
    if _sql:
        return _sql.get(name, key)
    return table(name).get_item(Key=key).get("Item")


def tenant_get(name: str, tenant_id: str, sort_key_name: str, sort_key_value):
    _require_tenant(tenant_id)
    if _sql:
        return _sql.tenant_get(name, tenant_id, sort_key_name, sort_key_value)
    key = {"tenant_id": tenant_id, sort_key_name: sort_key_value}
    return table(name).get_item(Key=key).get("Item")


def tenant_query(name: str, tenant_id: str, **kwargs):
    """Query a table's partition = tenant_id."""
    from boto3.dynamodb.conditions import Key

    _require_tenant(tenant_id)
    if _sql:
        return _sql.tenant_query(name, tenant_id, **kwargs)
    resp = table(name).query(
        KeyConditionExpression=Key("tenant_id").eq(tenant_id), **kwargs
    )
    return resp.get("Items", [])


def query_index(name: str, index: str, key_name: str, key_value, **kwargs):
    if _sql:
        return _sql.query_index(name, index, key_name, key_value, **kwargs)
    from boto3.dynamodb.conditions import Key

    resp = table(name).query(
        IndexName=index,
        KeyConditionExpression=Key(key_name).eq(key_value),
        **kwargs,
    )
    return resp.get("Items", [])


def update(name: str, key: dict, expr: str, values: dict, names: dict | None = None):
    if _sql:
        return _sql.update(name, key, expr, values, names)
    kwargs = dict(Key=key, UpdateExpression=expr, ExpressionAttributeValues=values)
    if names:
        kwargs["ExpressionAttributeNames"] = names
    table(name).update_item(**kwargs)


def delete(name: str, key: dict):
    if _sql:
        return _sql.delete(name, key)
    table(name).delete_item(Key=key)


# ── Cross-tenant (SUPER ADMIN ONLY) ────────────────────────────────────────
def scan_all(name: str, limit: int | None = None, filter_expr=None):
    """Full-table scan across all tenants. Only call from platform_admin."""
    kwargs = {}
    if limit:
        kwargs["Limit"] = limit
    if filter_expr is not None:
        kwargs["FilterExpression"] = filter_expr
    if _sql:
        return _sql.scan_all(name, limit=limit)
    items, resp = [], table(name).scan(**kwargs)
    items.extend(resp.get("Items", []))
    while "LastEvaluatedKey" in resp and (limit is None or len(items) < limit):
        resp = table(name).scan(ExclusiveStartKey=resp["LastEvaluatedKey"], **kwargs)
        items.extend(resp.get("Items", []))
    return items[:limit] if limit else items


# ── Portable helpers (work on either backend) ──────────────────────────────
def project(name: str, tenant_id: str, fields: list[str],
            lengths: list[str] = ()) -> list[dict]:
    """
    Only the named top-level fields of each row in a tenant's partition.

    `lengths` names JSON array fields whose ELEMENT COUNT is wanted rather than
    their contents, returned as "<field>_count".
    """
    _require_tenant(tenant_id)
    if _sql:
        return _sql.project(name, tenant_id, fields, lengths)
    # DynamoDB has no server-side JSON extraction; a projection expression on
    # top-level attributes is the equivalent, and it does reduce transfer.
    from boto3.dynamodb.conditions import Key

    safe = [f for f in fields if f.isidentifier()]
    safe += [f for f in lengths if f.isidentifier() and f not in safe]
    resp = table(name).query(
        KeyConditionExpression=Key("tenant_id").eq(tenant_id),
        ProjectionExpression=", ".join(f"#f{i}" for i in range(len(safe))),
        ExpressionAttributeNames={f"#f{i}": f for i, f in enumerate(safe)},
    )
    out = []
    for raw in resp.get("Items", []):
        row = from_dynamo(raw)
        for f in lengths:
            row[f"{f}_count"] = len(row.get(f) or [])
        out.append(row)
    return out


def count_by(name: str, tenant_id: str, field: str,
             where: tuple[str, list[str]] | None = None) -> dict:
    """Count rows per distinct value of `field`, optionally filtered."""
    _require_tenant(tenant_id)
    if _sql:
        return _sql.count_by(name, tenant_id, field, where)
    out: dict = {}
    for raw in tenant_query(name, tenant_id):
        row = from_dynamo(raw)
        if where and str(row.get(where[0], "")).upper() not in {
                str(v).upper() for v in where[1]}:
            continue
        k = row.get(field)
        if k is not None:
            out[k] = out.get(k, 0) + 1
    return out


def query_prefix(name: str, partition, sk_prefix: str):
    """
    Every record whose sort key starts with `sk_prefix`.

    Competencies are keyed '<job_id>#<competency_id>' so a job's framework is
    one contiguous range. Call sites used Key('sk').begins_with(...) directly
    against boto3, which does not exist on SQL — this is the portable form.
    """
    if _sql:
        return _sql.query_prefix(name, partition, sk_prefix)
    from boto3.dynamodb.conditions import Key
    pk_name = "pk" if name in (config.T_RANKINGS, config.T_COMMS,
                               config.T_AGENT_ACTIVITY) else "tenant_id"
    resp = table(name).query(
        KeyConditionExpression=Key(pk_name).eq(partition) &
        Key("sk").begins_with(sk_prefix))
    return resp.get("Items", [])


def partition_query(name: str, partition, descending: bool = False, limit: int | None = None):
    """
    Every row under one partition key, for the tables keyed by a composite `pk`
    (rankings, communications, agent activity) rather than by tenant_id.
    """
    if _sql:
        rows = _sql.partition_query(name, partition)
    else:
        from boto3.dynamodb.conditions import Key
        kwargs = {"KeyConditionExpression": Key("pk").eq(partition),
                  "ScanIndexForward": not descending}
        if limit:
            kwargs["Limit"] = limit
        return table(name).query(**kwargs).get("Items", [])
    _, sk_name, _ = _sql.keys_of(name)
    rows.sort(key=lambda r: str(r.get(sk_name, "")), reverse=descending)
    return rows[:limit] if limit else rows


def update_if(name: str, key: dict, expr: str, values: dict, condition,
              dynamo_condition: str = None, names: dict | None = None,
              mutate=None) -> bool:
    """
    Conditional write. Returns True iff it applied.

    This is the primitive behind exactly-once evaluation and the agent lock, so
    it must be atomic on both backends. `condition` is a Python predicate over
    the current item (used by SQL); `dynamo_condition` is the equivalent
    ConditionExpression string.
    """
    if _sql:
        return _sql.update_if(name, key, expr, values, condition, names, mutate)
    from botocore.exceptions import ClientError
    if mutate:
        # DynamoDB cannot compute a value from the row inside the write, so
        # read first. The condition still guards the write, so a loser is
        # rejected rather than silently overwriting.
        values = {**values, **(mutate(get(name, key)) or {})}
    kwargs = dict(Key=key, UpdateExpression=expr, ExpressionAttributeValues=values)
    if dynamo_condition:
        kwargs["ConditionExpression"] = dynamo_condition
    if names:
        kwargs["ExpressionAttributeNames"] = names
    try:
        table(name).update_item(**kwargs)
        return True
    except ClientError as exc:
        if exc.response["Error"]["Code"] == "ConditionalCheckFailedException":
            return False
        raise
