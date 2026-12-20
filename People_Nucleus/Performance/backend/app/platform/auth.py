"""Who is calling. Until Microsoft sign-in exists (Proposal B), the only way in
is the dev sign-in: the X-Dev-Person header names a person in the access map.
It works only when PERF_DEV_SIGN_IN is true, which is off by default."""

from typing import Annotated

from fastapi import Depends, Header, HTTPException, Request, status
from sqlalchemy.orm import Session

from app.config import get_settings
from app.db import get_session
from app.platform.access import Actor
from app.platform.access_policy import AccessMapPolicy


def get_policy(
    session: Annotated[Session, Depends(get_session)], request: Request
) -> AccessMapPolicy:
    # The path goes into the audit entry of a read made under break-glass.
    return AccessMapPolicy(session, request_path=request.url.path)


def current_actor(
    policy: Annotated[AccessMapPolicy, Depends(get_policy)],
    x_dev_person: Annotated[str | None, Header()] = None,
) -> Actor:
    # Fail closed: off, deployed, or over real people data all refuse it.
    if not get_settings().dev_sign_in_allowed:
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "Sign-in is not available")
    if not x_dev_person:
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "Missing X-Dev-Person header")
    roles = policy.roles_of(x_dev_person)
    if not roles:
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "Unknown person")
    return Actor(person_ref=x_dev_person, roles=roles)
