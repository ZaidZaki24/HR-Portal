"""In-app notifications: each person sees and marks only their own."""

import uuid

import pytest

from app.platform import notifications
from app.platform.notifications import CHANNELS, InAppChannel


@pytest.fixture
def api(client, dev_sign_in):
    return client


def as_(person: str, write: bool = False) -> dict[str, str]:
    headers = {"X-Dev-Person": person}
    if write:
        headers["Idempotency-Key"] = str(uuid.uuid4())
    return headers


def nudge(session, recipient="P011", title="KPI waiting for you"):
    return notifications.notify(
        session,
        recipient=recipient,
        kind="kpi_nudge",
        title=title,
        body="Ali Raza submitted a KPI 5 working days ago.",
        link_path="/team",
    )


def test_release_1_delivers_in_the_app_only():
    # Plan 4B adds Teams here; nothing that calls notify changes.
    assert [type(c) for c in CHANNELS] == [InAppChannel]


def test_a_person_lists_their_own_newest_first(api, session):
    nudge(session, title="First")
    nudge(session, title="Second")
    nudge(session, recipient="P010", title="Not yours")
    page = api.get("/api/v1/notifications", headers=as_("P011")).json()
    assert [n["title"] for n in page["items"]] == ["Second", "First"]
    assert page["unread_count"] == 2
    assert page["next_cursor"] is None


def test_pages_continue_without_gaps(api, session):
    for i in range(5):
        nudge(session, title=f"N{i}")
    seen, cursor = [], None
    while True:
        params = {"limit": 2, **({"cursor": cursor} if cursor else {})}
        page = api.get("/api/v1/notifications", params=params, headers=as_("P011")).json()
        seen += [n["title"] for n in page["items"]]
        cursor = page["next_cursor"]
        if cursor is None:
            break
    assert sorted(seen) == ["N0", "N1", "N2", "N3", "N4"]
    assert len(seen) == 5


def test_marking_read_lowers_the_count(api, session):
    n = nudge(session)
    response = api.post(f"/api/v1/notifications/{n.id}/read", headers=as_("P011", write=True))
    assert response.status_code == 200
    first_read = response.json()["read_at"]
    assert first_read is not None
    # Marking again keeps the first time.
    again = api.post(f"/api/v1/notifications/{n.id}/read", headers=as_("P011", write=True))
    assert again.json()["read_at"] == first_read
    page = api.get("/api/v1/notifications", headers=as_("P011")).json()
    assert page["unread_count"] == 0
    unread = api.get("/api/v1/notifications", params={"unread": True}, headers=as_("P011"))
    assert unread.json()["items"] == []


def test_someone_elses_notification_is_not_found(api, session):
    n = nudge(session, recipient="P011")
    for person in ("P012", "P001", "P002"):  # not even the CEO or the CPO
        response = api.post(f"/api/v1/notifications/{n.id}/read", headers=as_(person, write=True))
        assert (response.status_code, response.json()["code"]) == (404, "not_found")
    missing = api.post(
        f"/api/v1/notifications/{uuid.uuid4()}/read", headers=as_("P011", write=True)
    )
    assert missing.status_code == 404


def test_a_bad_cursor_is_a_problem(api):
    response = api.get("/api/v1/notifications", params={"cursor": "nonsense"}, headers=as_("P011"))
    assert (response.status_code, response.json()["code"]) == (400, "bad_cursor")


def test_the_dev_sample_goes_to_the_caller(api):
    response = api.post("/api/v1/dev/notifications", json={}, headers=as_("P030", write=True))
    assert response.status_code == 201
    assert response.json()["kind"] == "dev_sample"
    page = api.get("/api/v1/notifications", headers=as_("P030")).json()
    assert page["unread_count"] == 1


def test_the_dev_sample_is_hidden_without_dev_sign_in(client):
    response = client.post("/api/v1/dev/notifications", json={}, headers=as_("P030", write=True))
    assert response.status_code == 404
