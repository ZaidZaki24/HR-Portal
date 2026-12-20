from collections.abc import Iterator

from sqlalchemy import create_engine
from sqlalchemy.orm import Session, sessionmaker

from app.config import get_settings

_settings = get_settings()

# pool_pre_ping: drop connections the network or the server closed while idle
# (the database is a separate server). connect_timeout: fail fast when it is
# unreachable instead of hanging the request.
engine = create_engine(
    _settings.database_url,
    pool_pre_ping=True,
    pool_size=_settings.db_pool_size,
    max_overflow=_settings.db_max_overflow,
    connect_args={"connect_timeout": _settings.db_connect_timeout_s},
)
SessionLocal = sessionmaker(engine, expire_on_commit=False)


def finish_request(session: Session, *, failed: bool) -> None:
    """What happens to a request's session once the route is done.

    Writes commit in their route (`idem.done`). A read that wrote audit entries
    (a look under break-glass, plan 3C) sets session.info["commit_reads"]; it
    is committed once the request has succeeded. A request that failed keeps
    nothing it wrote, except records queued in session.info["keep_on_failure"]
    (an agent call that was switched off or could not answer, plan R2-1B),
    which are written after the rollback, on success or failure alike."""
    keep = session.info.pop("keep_on_failure", [])
    if failed:
        session.rollback()
    elif session.info.pop("commit_reads", False):
        session.commit()
    if keep:
        session.add_all(keep)
        session.commit()


def get_session() -> Iterator[Session]:
    """FastAPI dependency: one session per request, closed afterwards
    (`finish_request` says what is kept)."""
    with SessionLocal() as session:
        try:
            yield session
        except Exception:
            finish_request(session, failed=True)
            raise
        finish_request(session, failed=False)
