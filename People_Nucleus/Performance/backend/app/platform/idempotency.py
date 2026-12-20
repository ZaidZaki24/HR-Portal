"""Idempotency keys (T-14, owner, 7 Oct 2026; Developer BRD section 8 *).

Every write carries an `Idempotency-Key` header. The first request with a key
does the write and stores its answer under that key, in the same transaction;
a repeat with the same key and the same request gets the stored answer and
changes nothing. So a retry after a lost connection never does a write twice.

- No key: 400 idempotency_key_required.
- The same key with a different request: 422 idempotency_key_reused.
- Keys belong to the person sending them; two people's keys never collide.
- A failed write stores nothing, so the same key can be tried again.
- Two requests with the same key at once: the second waits for the first's
  transaction, then gets its answer.
- Keys are purged after the `idempotency_key_hours` run-time setting.

In a write route:

    def put_thing(body: ThingChange, idem: Annotated[Idempotency, Depends(idempotency)]):
        if (replay := idem.begin(body)) is not None:
            return replay
        ...  # the write
        return idem.done(200, result)  # stores the answer and commits
"""

import hashlib
import json
from collections.abc import Iterator
from typing import Annotated, Any

from fastapi import Depends, Header, Request
from fastapi.encoders import jsonable_encoder
from fastapi.responses import JSONResponse
from pydantic import BaseModel
from sqlalchemy import delete, func, select, update
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.orm import Session

from app.db import get_session
from app.platform.access import Actor
from app.platform.auth import current_actor
from app.platform.models import IdempotencyKey
from app.platform.problems import ProblemError

MAX_KEY_LENGTH = 128


def write_session(session: Annotated[Session, Depends(get_session)]) -> Iterator[Session]:
    """The request's session for a write: anything left uncommitted when the
    route fails is rolled back, including its idempotency key."""
    try:
        yield session
    except Exception:
        session.rollback()
        raise


class Idempotency:
    def __init__(self, session: Session, actor: Actor, key: str, method: str, path: str) -> None:
        self.session = session
        self.actor = actor
        self.key = key
        self.method = method
        self.path = path

    def _request_hash(self, body: BaseModel | dict[str, Any] | None) -> bytes:
        data = body.model_dump(mode="json") if isinstance(body, BaseModel) else body
        canonical = json.dumps(
            {"method": self.method, "path": self.path, "body": data},
            sort_keys=True,
            separators=(",", ":"),
            ensure_ascii=False,
        )
        return hashlib.sha256(canonical.encode("utf-8")).digest()

    def begin(self, body: BaseModel | dict[str, Any] | None = None) -> JSONResponse | None:
        """Claim the key. Returns the stored answer if the key was used before
        for this same request; None if this request is the first."""
        request_hash = self._request_hash(body)
        claimed = self.session.execute(
            insert(IdempotencyKey)
            .values(
                person_ref=self.actor.person_ref,
                key=self.key,
                method=self.method,
                path=self.path,
                request_hash=request_hash,
            )
            .on_conflict_do_nothing()
            .returning(IdempotencyKey.key)
        ).scalar()
        if claimed is not None:
            return None
        stored = self.session.scalars(
            select(IdempotencyKey).where(
                IdempotencyKey.person_ref == self.actor.person_ref,
                IdempotencyKey.key == self.key,
            )
        ).one()
        if stored.request_hash != request_hash:
            raise ProblemError(
                422,
                "idempotency_key_reused",
                "This Idempotency-Key was already used for a different request.",
            )
        if stored.status_code is None or stored.response_body is None:
            raise ProblemError(409, "request_in_progress", "This request is still being handled.")
        answer = stored.response_body
        return JSONResponse(
            answer["body"], status_code=stored.status_code, headers=answer.get("headers") or None
        )

    def done(
        self, status_code: int, content: Any, headers: dict[str, str] | None = None
    ) -> JSONResponse:
        """Store the answer under the key, commit the write with it, answer."""
        body = jsonable_encoder(content)
        self.session.execute(
            update(IdempotencyKey)
            .where(
                IdempotencyKey.person_ref == self.actor.person_ref,
                IdempotencyKey.key == self.key,
            )
            .values(status_code=status_code, response_body={"body": body, "headers": headers or {}})
        )
        self.session.commit()
        return JSONResponse(body, status_code=status_code, headers=headers)


def idempotency(
    request: Request,
    session: Annotated[Session, Depends(write_session)],
    actor: Annotated[Actor, Depends(current_actor)],
    idempotency_key: Annotated[str | None, Header()] = None,
) -> Idempotency:
    key = (idempotency_key or "").strip()
    if not key:
        raise ProblemError(
            400,
            "idempotency_key_required",
            "Send an Idempotency-Key header with every change.",
        )
    if len(key) > MAX_KEY_LENGTH:
        raise ProblemError(
            400,
            "idempotency_key_invalid",
            f"An Idempotency-Key is at most {MAX_KEY_LENGTH} characters.",
        )
    return Idempotency(session, actor, key, request.method, request.url.path)


def purge(session: Session, hours: int) -> int:
    """Remove keys older than `hours`. Returns how many went."""
    result = session.execute(
        delete(IdempotencyKey).where(
            IdempotencyKey.created_at < func.now() - func.make_interval(0, 0, 0, 0, hours)
        )
    )
    return result.rowcount or 0
