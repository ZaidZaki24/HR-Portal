"""Health endpoints for OpenShift probes and the status page.

- /health/live: the process is up. Never touches the database, so a database
  outage does not make OpenShift restart every pod.
- /health/ready: the database is reachable. Answers 503 when it is not, so
  OpenShift stops routing requests to the pod until it recovers.
"""

from typing import Annotated, Literal

from fastapi import APIRouter, Depends, Response
from pydantic import BaseModel
from sqlalchemy import text
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.orm import Session

from app.db import get_session

router = APIRouter(prefix="/health", tags=["health"])


class Live(BaseModel):
    status: Literal["ok"]


class Health(BaseModel):
    status: Literal["ok", "degraded"]
    database: Literal["ok", "unreachable"]
    schema_revision: str | None  # Alembic revision the database is at


@router.get("/live", operation_id="getLive")
def get_live() -> Live:
    return Live(status="ok")


@router.get("/ready", operation_id="getReady", responses={503: {"model": Health}})
def get_ready(session: Annotated[Session, Depends(get_session)], response: Response) -> Health:
    try:
        revision = session.execute(text("SELECT version_num FROM alembic_version")).scalar()
    except SQLAlchemyError:
        response.status_code = 503
        return Health(status="degraded", database="unreachable", schema_revision=None)
    return Health(status="ok", database="ok", schema_revision=revision)
