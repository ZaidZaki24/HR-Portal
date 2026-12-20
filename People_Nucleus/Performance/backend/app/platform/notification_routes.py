"""Notifications resources (docs/api_contract.md, "Notifications")."""

import base64
import uuid
from datetime import datetime
from typing import Annotated

from fastapi import APIRouter, Depends, Query
from pydantic import BaseModel
from sqlalchemy.orm import Session

from app.platform import notifications
from app.platform.access import Action, Actor, DataClass, Resource
from app.platform.access_policy import KIND_NOTIFICATION, AccessMapPolicy
from app.platform.auth import current_actor, get_policy
from app.platform.idempotency import Idempotency, idempotency
from app.platform.models import Notification
from app.platform.problems import ProblemError
from app.platform.routes import dev_tools_enabled

router = APIRouter(tags=["notifications"])


class NotificationOut(BaseModel):
    id: uuid.UUID
    kind: str
    title: str
    body: str
    link_path: str | None
    created_at: datetime
    read_at: datetime | None


class NotificationPage(BaseModel):
    items: list[NotificationOut]
    next_cursor: str | None
    unread_count: int


def _out(n: Notification) -> NotificationOut:
    return NotificationOut(
        id=n.id,
        kind=n.kind,
        title=n.title,
        body=n.body,
        link_path=n.link_path,
        created_at=n.created_at,
        read_at=n.read_at,
    )


def _cursor(n: Notification) -> str:
    raw = f"{n.created_at.isoformat()}|{n.id}"
    return base64.urlsafe_b64encode(raw.encode()).decode()


def _after(cursor: str) -> tuple[datetime, uuid.UUID]:
    try:
        created, ident = base64.urlsafe_b64decode(cursor.encode()).decode().split("|")
        return datetime.fromisoformat(created), uuid.UUID(ident)
    except ValueError as exc:
        raise ProblemError(400, "bad_cursor", "This page link is not valid.") from exc


def _own(policy: AccessMapPolicy, actor: Actor, n: Notification | None) -> Notification:
    """The notification if it is the actor's; otherwise 404, revealing nothing."""
    if n is None:
        raise ProblemError(404, "not_found")
    resource = Resource(
        DataClass.NOTIFICATIONS,
        subject_person_ref=n.recipient_person_ref,
        unit_ref=None,
        kind=KIND_NOTIFICATION,
    )
    if not policy.check(actor, Action.READ, resource).allowed:
        raise ProblemError(404, "not_found")
    return n


@router.get("/notifications", operation_id="listNotifications")
def list_notifications(
    actor: Annotated[Actor, Depends(current_actor)],
    policy: Annotated[AccessMapPolicy, Depends(get_policy)],
    unread: bool = False,
    limit: Annotated[int, Query(ge=1, le=200)] = 50,
    cursor: str | None = None,
) -> NotificationPage:
    """The caller's own notifications, newest first."""
    session: Session = policy.session
    rows = notifications.list_for(
        session,
        actor.person_ref,
        unread_only=unread,
        limit=limit + 1,
        after=_after(cursor) if cursor else None,
    )
    page, more = rows[:limit], len(rows) > limit
    return NotificationPage(
        items=[_out(n) for n in page],
        next_cursor=_cursor(page[-1]) if more and page else None,
        unread_count=notifications.unread_count(session, actor.person_ref),
    )


@router.post("/notifications/{notification_id}/read", operation_id="markNotificationRead")
def mark_notification_read(
    notification_id: uuid.UUID,
    actor: Annotated[Actor, Depends(current_actor)],
    policy: Annotated[AccessMapPolicy, Depends(get_policy)],
    idem: Annotated[Idempotency, Depends(idempotency)],
) -> NotificationOut:
    session = policy.session
    n = _own(policy, actor, session.get(Notification, notification_id))
    if (replay := idem.begin({"id": str(notification_id)})) is not None:
        return replay  # type: ignore[return-value]
    notifications.mark_read(session, n)
    return idem.done(200, _out(n))  # type: ignore[return-value]


class DevNotification(BaseModel):
    title: str = "Sample reminder"
    body: str = "A sample sent from the access check, to try the notifications screen."


@router.post(
    "/dev/notifications",
    operation_id="sendDevNotification",
    dependencies=[Depends(dev_tools_enabled)],
    status_code=201,
)
def send_dev_notification(
    body: DevNotification,
    actor: Annotated[Actor, Depends(current_actor)],
    policy: Annotated[AccessMapPolicy, Depends(get_policy)],
    idem: Annotated[Idempotency, Depends(idempotency)],
) -> NotificationOut:
    """Development only: send the caller a sample notification, to try the
    screens before the reminders of plan 3B exist."""
    if (replay := idem.begin(body)) is not None:
        return replay  # type: ignore[return-value]
    n = notifications.notify(
        policy.session,
        recipient=actor.person_ref,
        kind="dev_sample",
        title=body.title,
        body=body.body,
        link_path="/notifications",
    )
    return idem.done(201, _out(n))  # type: ignore[return-value]
