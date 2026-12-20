"""
Moxiv Enterprise — async worker (ECS: moxiv-worker-service).

Long-polls SQS. For each completed interview: build transcript -> Claude
evaluation (Sonnet) -> weight + gate (scoring) -> store InterviewResult ->
finalize integrity -> recompute per-role rankings. Scales on queue depth so
evaluation bursts never touch live-interview latency.
"""
import json
import logging
import time

import boto3
from dotenv import load_dotenv

load_dotenv()

from app.core import config
from app.modules.interviews import pipeline as interview_pipeline

logging.basicConfig(level=logging.INFO,
                    format="%(asctime)s [%(levelname)s] %(name)s | %(message)s")
log = logging.getLogger("moxiv.worker")

sqs = boto3.client("sqs", region_name=config.SQS_REGION)


def evaluate_interview(tenant_id: str, interview_id: str):
    # Delegate to the shared pipeline. The claim inside guarantees an interview
    # is evaluated exactly once even if the Interview Agent also picks it up.
    interview_pipeline.evaluate_interview(tenant_id, interview_id, owner="worker")


def run():
    log.info("worker started; polling %s", config.SQS_QUEUE_URL)
    while True:
        # One at a time, with a long visibility window: evaluation (~3 min) plus
        # the recording stitch can exceed a couple of minutes, and a short
        # timeout makes SQS redeliver the message mid-run — the same interview
        # then gets evaluated two or three times over. 10 minutes is safe.
        resp = sqs.receive_message(
            QueueUrl=config.SQS_QUEUE_URL, MaxNumberOfMessages=1,
            WaitTimeSeconds=20, VisibilityTimeout=600)
        messages = resp.get("Messages", [])
        if not messages:
            continue
        for m in messages:
            try:
                body = json.loads(m["Body"])
                evaluate_interview(body["tenant_id"], body["interview_id"])
                sqs.delete_message(QueueUrl=config.SQS_QUEUE_URL,
                                   ReceiptHandle=m["ReceiptHandle"])
            except Exception as exc:  # noqa: BLE001
                log.exception("message failed (will retry / DLQ): %s", exc)
                time.sleep(1)


if __name__ == "__main__":
    run()
