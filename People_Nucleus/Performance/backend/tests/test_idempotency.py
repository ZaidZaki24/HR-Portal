"""Idempotency keys (T-14): a write repeated with the same key is done once
and answered the same way; a key is required on every write."""

import uuid
from datetime import UTC, datetime, timedelta

import pytest
from sqlalchemy import func, select, update

from app.platform import idempotency
from app.platform.models import IdempotencyKey, Notification

SAMPLE = "/api/v1/dev/notifications"


@pytest.fixture
def api(client, dev_sign_in):
    return client


def send(api, key, person="P012", body=None):
    headers = {"X-Dev-Person": person}
    if key is not None:
        headers["Idempotency-Key"] = key
    return api.post(SAMPLE, json=body or {}, headers=headers)


def notifications_of(session, person) -> int:
    return session.scalar(
        select(func.count())
        .select_from(Notification)
        .where(Notification.recipient_person_ref == person)
    )


@pytest.mark.parametrize("key", [None, "", "   "])
def test_every_write_needs_a_key(api, session, key):
    response = send(api, key)
    assert (response.status_code, response.json()["code"]) == (400, "idempotency_key_required")
    assert notifications_of(session, "P012") == 0


def test_an_overlong_key_is_refused(api):
    response = send(api, "k" * 129)
    assert (response.status_code, response.json()["code"]) == (400, "idempotency_key_invalid")


def test_a_repeat_is_answered_the_same_and_done_once(api, session):
    key = str(uuid.uuid4())
    first = send(api, key)
    again = send(api, key)
    assert first.status_code == again.status_code == 201
    assert again.json() == first.json()
    assert notifications_of(session, "P012") == 1


def test_the_same_key_for_a_different_request_is_refused(api, session):
    key = str(uuid.uuid4())
    send(api, key, body={"title": "One"})
    response = send(api, key, body={"title": "Two"})
    assert (response.status_code, response.json()["code"]) == (422, "idempotency_key_reused")
    assert notifications_of(session, "P012") == 1


def test_keys_belong_to_the_person_sending_them(api, session):
    key = "shared-key"
    assert send(api, key, person="P012").status_code == 201
    assert send(api, key, person="P013").status_code == 201
    assert notifications_of(session, "P013") == 1


def test_a_failed_write_keeps_no_key(api):
    key = str(uuid.uuid4())
    headers = {"X-Dev-Person": "P002", "Idempotency-Key": key, "If-Match": '"default"'}
    bad = api.put(
        "/api/v1/settings/kpi_weight_max", json={"value": "lots", "reason": "x"}, headers=headers
    )
    assert bad.status_code == 422
    # The key was not used up: the corrected request with it goes through.
    good = api.put(
        "/api/v1/settings/kpi_weight_max", json={"value": "35", "reason": "x"}, headers=headers
    )
    assert good.status_code == 200, good.json()


def test_a_replayed_change_keeps_its_answer_and_etag(api):
    headers = {"X-Dev-Person": "P002", "Idempotency-Key": "retry-1", "If-Match": '"default"'}
    body = {"value": "35", "reason": "ELT decision"}
    first = api.put("/api/v1/settings/kpi_weight_max", json=body, headers=headers)
    # The connection dropped; the client sends exactly the same request again.
    again = api.put("/api/v1/settings/kpi_weight_max", json=body, headers=headers)
    assert again.status_code == 200
    assert again.json() == first.json()
    assert again.headers["ETag"] == first.headers["ETag"]


def test_old_keys_are_purged(session):
    old, new = (
        IdempotencyKey(
            person_ref="P012", key=k, method="POST", path="/x", request_hash=b"h", status_code=201
        )
        for k in ("old", "new")
    )
    session.add_all([old, new])
    session.flush()
    session.execute(
        update(IdempotencyKey)
        .where(IdempotencyKey.key == "old")
        .values(created_at=datetime.now(UTC) - timedelta(hours=25))
    )
    assert idempotency.purge(session, hours=24) == 1
    assert session.scalars(select(IdempotencyKey.key)).all() == ["new"]
