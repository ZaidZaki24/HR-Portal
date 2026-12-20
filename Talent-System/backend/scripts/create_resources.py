"""
One-shot local provisioning: creates every DynamoDB table (+ GSIs), the S3
buckets, and the SQS queue this app needs — in whatever AWS account your
credentials point at. Idempotent: skips anything that already exists.

Run:  python create_resources.py
Then paste the printed .env values into backend/.env and restart the API + worker.
"""
import os

import boto3
from botocore.exceptions import ClientError

from app.core import config

REGION = config.AWS_REGION

# Your account enforces a required tag on resource creation
# (policy: RequireProjectTagOnCreate). Confirmed values for this account:
#   key = "project", value = "Moxiv". Override via env if your org differs.
TAG_KEY = os.environ.get("PROJECT_TAG_KEY", "project")
TAG_VALUE = os.environ.get("PROJECT_TAG_VALUE", "Moxiv")
DDB_TAGS = [{"Key": TAG_KEY, "Value": TAG_VALUE}]
SQS_TAGS = {TAG_KEY: TAG_VALUE}
dynamo = boto3.client("dynamodb", region_name=REGION)
s3 = boto3.client("s3", region_name=REGION)
sqs = boto3.client("sqs", region_name=REGION)
sts = boto3.client("sts", region_name=REGION)

ACCOUNT = sts.get_caller_identity()["Account"]


def _attr(defs):
    return [{"AttributeName": n, "AttributeType": "S"} for n in defs]


# name -> (hash, range|None, [ (index_name, hash, range|None) ])
TABLES = {
    config.T_TENANTS:     ("tenant_id", None, []),
    config.T_USERS:       ("tenant_id", "user_id", [("email-index", "email", None)]),
    # cnic-index is how the candidate portal finds ALL roles a person applied to
    config.T_CANDIDATES:  ("tenant_id", "candidate_id",
                           [("email-index", "email", None), ("job-index", "job_id", None),
                            ("cnic-index", "cnic", None)]),
    config.T_PROFILES:    ("tenant_id", "candidate_id", []),
    config.T_JOBS:        ("tenant_id", "job_id", []),
    config.T_COMPETENCIES:("tenant_id", "sk", []),
    config.T_PIPELINES:   ("tenant_id", "job_id", []),
    config.T_INTERVIEWS:  ("tenant_id", "interview_id",
                           [("job-index", "job_id", None), ("candidate-index", "candidate_id", None)]),
    config.T_RESULTS:     ("tenant_id", "interview_id", [("job-index", "job_id", None)]),
    config.T_RANKINGS:    ("pk", "candidate_id", []),
    config.T_INTEGRITY:   ("tenant_id", "interview_id", []),
    config.T_SESSIONS:    ("tenant_id", "session_id", []),
    config.T_AUDIT:       ("tenant_id", "sk", []),
    config.T_COMMS:       ("pk", "ts", []),
    # autonomous agents: registry/state + per-action activity feed
    config.T_AGENTS:      ("tenant_id", "agent_id", []),
    config.T_AGENT_ACTIVITY: ("pk", "ts", []),
}


def create_table(name, hash_key, range_key, gsis):
    key_schema = [{"AttributeName": hash_key, "KeyType": "HASH"}]
    attrs = {hash_key}
    if range_key:
        key_schema.append({"AttributeName": range_key, "KeyType": "RANGE"})
        attrs.add(range_key)

    gsi_defs = []
    for idx_name, idx_hash, idx_range in gsis:
        ks = [{"AttributeName": idx_hash, "KeyType": "HASH"}]
        attrs.add(idx_hash)
        if idx_range:
            ks.append({"AttributeName": idx_range, "KeyType": "RANGE"})
            attrs.add(idx_range)
        gsi_defs.append({"IndexName": idx_name, "KeySchema": ks,
                         "Projection": {"ProjectionType": "ALL"}})

    params = {
        "TableName": name,
        "KeySchema": key_schema,
        "AttributeDefinitions": _attr(attrs),
        "BillingMode": "PAY_PER_REQUEST",
    }
    if gsi_defs:
        params["GlobalSecondaryIndexes"] = gsi_defs
    params["Tags"] = DDB_TAGS
    try:
        dynamo.create_table(**params)
        print(f"  ✓ created table {name}")
    except ClientError as e:
        if e.response["Error"]["Code"] == "ResourceInUseException":
            print(f"  · table {name} already exists")
            _ensure_gsis(name, gsis, attrs)
        else:
            raise


def _ensure_gsis(name, gsis, attrs):
    """Existing table: add any GSI that's missing (one UpdateTable per index)."""
    if not gsis:
        return
    desc = dynamo.describe_table(TableName=name)["Table"]
    existing = {i["IndexName"] for i in desc.get("GlobalSecondaryIndexes", [])}
    for idx_name, idx_hash, idx_range in gsis:
        if idx_name in existing:
            continue
        ks = [{"AttributeName": idx_hash, "KeyType": "HASH"}]
        if idx_range:
            ks.append({"AttributeName": idx_range, "KeyType": "RANGE"})
        try:
            dynamo.update_table(
                TableName=name,
                AttributeDefinitions=_attr(attrs),
                GlobalSecondaryIndexUpdates=[{
                    "Create": {"IndexName": idx_name, "KeySchema": ks,
                               "Projection": {"ProjectionType": "ALL"}}
                }],
            )
            print(f"    + adding index {idx_name} to {name} (backfilling…)")
            dynamo.get_waiter("table_exists").wait(TableName=name)
        except ClientError as e:
            code = e.response["Error"]["Code"]
            if code in ("ResourceInUseException", "LimitExceededException"):
                print(f"    · {name}/{idx_name}: another index is still building — rerun in a minute")
            else:
                print(f"    ✗ {name}/{idx_name}: {code}")


def create_bucket(name):
    try:
        if REGION == "us-east-1":
            s3.create_bucket(Bucket=name)
        else:
            s3.create_bucket(Bucket=name,
                             CreateBucketConfiguration={"LocationConstraint": REGION})
        print(f"  ✓ created bucket {name}")
        return True
    except ClientError as e:
        code = e.response["Error"]["Code"]
        if code in ("BucketAlreadyOwnedByYou", "BucketAlreadyExists"):
            print(f"  · bucket {name} already exists")
            return True
        if code in ("AccessDenied", "AccessDeniedException"):
            print(f"  ✗ cannot create bucket {name} (policy forbids untagged create).")
            print("    → reuse an existing bucket instead; see the note at the end.")
            return False
        raise


def create_queue(name):
    try:
        url = sqs.create_queue(QueueName=name, tags=SQS_TAGS)["QueueUrl"]
        print(f"  ✓ queue {name}")
        return url
    except ClientError as e:
        if "QueueAlreadyExists" in str(e):
            return sqs.get_queue_url(QueueName=name)["QueueUrl"]
        raise


if __name__ == "__main__":
    print(f"Account {ACCOUNT} · region {REGION}\n")

    print("DynamoDB tables:")
    for name, (h, r, gsis) in TABLES.items():
        create_table(name, h, r, gsis)

    # bucket names must be globally unique -> suffix with account id
    art = f"{config.ARTIFACTS_BUCKET}-{ACCOUNT}"
    ana = f"{config.ANALYTICS_BUCKET}-{ACCOUNT}"
    print("\nS3 buckets:")
    art_ok = create_bucket(art)
    create_bucket(ana)

    print("\nSQS:")
    dlq = create_queue("moxiv-interview-dlq")
    q = create_queue("moxiv-interview-queue")

    print("\n" + "=" * 64)
    print("Paste these into backend/.env, then restart the API + worker:\n")
    print(f"AWS_REGION={REGION}")
    print(f"SQS_QUEUE_URL={q}")
    if art_ok:
        print(f"MOXIV_ARTIFACTS_BUCKET={art}")
        print(f"MOXIV_ANALYTICS_BUCKET={ana}")
    else:
        print("# Bucket creation is blocked by your tag policy — reuse an EXISTING bucket:")
        print("#   aws s3 ls          # pick one you own (e.g. your v1 'moxiv' bucket)")
        print("MOXIV_ARTIFACTS_BUCKET=<existing-bucket-name>")
        print("MOXIV_ANALYTICS_BUCKET=<existing-bucket-name>")
    print("=" * 64)
