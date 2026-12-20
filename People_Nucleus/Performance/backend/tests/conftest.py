"""Test setup: a real PostgreSQL test database, set up like production.

- Migrations run as the owner role; tests run as the application role, so a
  missing privilege fails here as it would in production.
- The made-up organisation is loaded once per test run.
- Each test runs inside a transaction that is rolled back afterwards.

The database is wiped and migrated at the start of every run, so its name must
end in "_test". Override with PERF_TEST_DATABASE_URL and
PERF_TEST_MIGRATION_DATABASE_URL (CI does).
"""

import os
from collections.abc import Iterator

import pytest
from sqlalchemy.engine import make_url

TEST_APP_URL = os.environ.get(
    "PERF_TEST_DATABASE_URL", "postgresql+psycopg://perf_app:perf_app@localhost:5432/perf_test"
)
TEST_OWNER_URL = os.environ.get(
    "PERF_TEST_MIGRATION_DATABASE_URL",
    "postgresql+psycopg://perf_owner:perf_owner@localhost:5432/perf_test",
)
for url in (TEST_APP_URL, TEST_OWNER_URL):
    if not (make_url(url).database or "").endswith("_test"):
        raise RuntimeError(f"Refusing to run tests against a non-test database: {url}")

# Must be set before anything imports app.config or app.db.
os.environ["PERF_DATABASE_URL"] = TEST_APP_URL
os.environ["PERF_MIGRATION_DATABASE_URL"] = TEST_OWNER_URL
os.environ["PERF_DEV_SIGN_IN"] = "false"
os.environ["PERF_PEOPLE_SOURCE"] = "stand_in"
os.environ["PERF_M365_SOURCE"] = "stand_in"
# Tests see the made-up unit names, never a demo's real ones.
os.environ["PERF_ORG_UNIT_NAMES_FILE"] = ""
# ...and the made-up people, never a demo's real organisation (A-103).
os.environ["PERF_STAND_IN_ORG_FILE"] = ""
# Tests never call a real AI provider, whatever backend/.env says.
os.environ["PERF_AI_PROVIDER"] = "stand_in"
os.environ["PERF_AI_API_KEY"] = ""
# The BRD's cascade unless a test asks for the manager rule (A-105).
os.environ["PERF_GOAL_PARENT_RULE"] = "cascade"
# A test-only master key for check-in transcripts (T-15), never a real one.
os.environ["PERF_TRANSCRIPT_MASTER_KEY"] = "dGVzdC1vbmx5LXRyYW5zY3JpcHQta2V5LTMyLWJ5dGU="
os.environ["PERF_TRANSCRIPT_KEY_ID"] = "test-1"

from alembic import command  # noqa: E402
from alembic.config import Config  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402
from sqlalchemy.orm import Session  # noqa: E402

from app.config import get_settings  # noqa: E402
from app.db import SessionLocal, engine, finish_request, get_session  # noqa: E402
from app.main import app  # noqa: E402
from app.platform.access import Actor  # noqa: E402
from app.platform.access_policy import AccessMapPolicy  # noqa: E402
from app.platform.stand_in.load import load_stand_in  # noqa: E402

BACKEND_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


@pytest.fixture(scope="session", autouse=True)
def migrated_database() -> None:
    """Fresh schema for the run (as owner), then the made-up organisation (as app)."""
    cfg = Config(os.path.join(BACKEND_DIR, "alembic.ini"))
    cfg.set_main_option("script_location", os.path.join(BACKEND_DIR, "migrations"))
    command.downgrade(cfg, "base")
    command.upgrade(cfg, "head")
    with SessionLocal.begin() as session:
        load_stand_in(session)


@pytest.fixture
def session() -> Iterator[Session]:
    """A session whose work is rolled back after the test. Code under test may
    commit or roll back; that only touches a savepoint."""
    connection = engine.connect()
    outer = connection.begin()
    db = Session(bind=connection, join_transaction_mode="create_savepoint")
    try:
        yield db
    finally:
        db.close()
        outer.rollback()
        connection.close()


@pytest.fixture
def policy(session: Session) -> AccessMapPolicy:
    return AccessMapPolicy(session)


@pytest.fixture
def actor_for(policy: AccessMapPolicy):
    """actor_for("P011") -> Actor with the roles the access map gives P011."""

    def make(person_ref: str) -> Actor:
        return Actor(person_ref=person_ref, roles=policy.roles_of(person_ref))

    return make


@pytest.fixture
def client(session: Session) -> Iterator[TestClient]:
    """API client using the test session; dev sign-in off unless a test turns it on."""

    def test_session() -> Iterator[Session]:
        # As get_session, so a failed request keeps only what it should.
        try:
            yield session
        except Exception:
            finish_request(session, failed=True)
            raise
        finish_request(session, failed=False)

    app.dependency_overrides[get_session] = test_session
    try:
        yield TestClient(app)
    finally:
        app.dependency_overrides.clear()


@pytest.fixture
def dev_sign_in(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(get_settings(), "dev_sign_in", True)
