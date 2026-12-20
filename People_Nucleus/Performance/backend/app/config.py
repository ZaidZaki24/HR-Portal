import os
from functools import lru_cache
from typing import Literal

from pydantic import AliasChoices, Field, SecretStr
from pydantic_settings import BaseSettings, SettingsConfigDict
from sqlalchemy.engine import make_url


class Settings(BaseSettings):
    """Process configuration, read from the environment (or backend/.env).

    These are deployment settings only. Run-time business settings (goal-setting
    window, weight limits, nudge days, agent switches) live in the database.

    The database is an outside server reached by URL: a local container in
    development, the dedicated PostgreSQL server in OpenShift environments
    (docs/database.md). TLS options go in the URL, e.g.
    ?sslmode=verify-full&sslrootcert=/etc/perf/db-ca.crt
    """

    # PERF_ENV_FILE may name an env file elsewhere (for example outside a
    # synced folder) so real keys need not sit in backend/. Default: ".env" in
    # the working directory, as before. OS environment variables still win.
    model_config = SettingsConfigDict(
        env_file=os.environ.get("PERF_ENV_FILE") or ".env", env_prefix="PERF_", extra="ignore"
    )

    # Our own database, as the application role (rows only, no schema changes).
    # SQLAlchemy URL form, psycopg 3 driver.
    database_url: str = "postgresql+psycopg://perf_app:perf_app@localhost:5432/perf"

    # The same database as the owner role, used only by Alembic migrations.
    # Never given to the running backend or worker.
    migration_database_url: str = "postgresql+psycopg://perf_owner:perf_owner@localhost:5432/perf"

    # Connections each backend or worker process keeps open. Every OpenShift pod
    # holds up to pool_size + max_overflow, so the total across pods must stay
    # below the server's max_connections (docs/database.md).
    db_pool_size: int = 5
    db_max_overflow: int = 5
    db_connect_timeout_s: int = 5

    # Origins allowed to call the API from a browser (the web app in development).
    cors_origins: list[str] = ["http://localhost:3000"]

    # Where people data comes from. Only the made-up organisation exists until
    # Oracle HCM access arrives (X-04); plan 4A adds the real source.
    people_source: Literal["stand_in"] = "stand_in"

    # Demo only (owner, 19 Oct 2026): a JSON file of {unit_ref: name} that
    # renames the made-up organisation's units with Jazz's real division
    # names, made by scripts/org/unit_names_from_excel.py. The people stay
    # made-up. Relative to the working directory; a missing file changes nothing.
    org_unit_names_file: str | None = None

    # Demo only (owner, 20 Oct 2026, A-103): an organisation file in the shape
    # of stand_in/jazzworld_org.json with real People & Organization people,
    # made by scripts/org/people_org_from_excel.py into git-ignored local/.
    # Replaces the made-up organisation. Relative to the working directory; a
    # missing file changes nothing. Never set in tests.
    stand_in_org_file: str | None = None

    # Demo only (owner, 21 Oct 2026, A-117): the git-ignored file naming the
    # guided walkthrough's people and its draft KPI (app/platform/stand_in/
    # tour.py), e.g. local/demo_2026.json. Unset: no walkthrough. Never set
    # in tests except their own file.
    demo_tour_file: str | None = None

    # Demo only (owner, 3 Nov 2026, A-238): a git-ignored file of made-up pay
    # records in the shape of stand_in/pay_records.json, read with whichever
    # organisation file is in use, so the local demo can show pay, the bonus
    # and the salary review. On the real P&O organisation this puts made-up
    # salaries beside real names, on a developer's machine only: refused
    # anywhere deployed. Unset: the made-up organisation keeps its own pay
    # records and any other organisation has none (A-175).
    stand_in_pay_file: str | None = None

    # Where calendars, Teams meetings and transcripts come from (plan R2-1C,
    # A-57). Only the made-up stand-in exists until Microsoft access arrives
    # (X-19, Proposal B); plan R2-4A adds the real connector.
    m365_source: Literal["stand_in"] = "stand_in"

    # Dev sign-in: act as any person by sending the X-Dev-Person header. Off by
    # default; never switch it on in an environment with real people data.
    dev_sign_in: bool = False

    # The model gateway's provider (T-04; owner, 8 Oct 2026: a deployment
    # setting). "stand_in" is written rules inside the backend: no AI, nothing
    # leaves. "openai_compatible" calls a chat-completions API (Groq, for
    # one) at ai_base_url with ai_model; the goal text then leaves Jazz's
    # infrastructure (owner, 5 Oct 2026). "anthropic" calls Claude through
    # Anthropic's own API with the voice assistant's key (ANTHROPIC_API_KEY;
    # owner, 4 Nov 2026), ai_model (default Claude Opus 5.5) at ai_effort, and
    # needs no address. The key comes from the environment only and is never
    # logged or stored.
    ai_provider: Literal["stand_in", "anthropic", "openai_compatible"] = "stand_in"
    ai_base_url: str = ""
    ai_model: str = ""
    ai_api_key: SecretStr | None = None
    ai_timeout_s: int = 20
    # How that API takes a request. "openai": temperature 0 and JSON mode
    # (Groq, OpenAI). "anthropic": Anthropic's OpenAI-compatible address
    # refuses both for current models, so neither is sent; the JSON then comes
    # from the prompt and is read leniently (A-105 demo).
    ai_dialect: Literal["openai", "anthropic"] = "openai"
    # How hard Claude thinks before it answers ("anthropic" only): a draft KPI
    # is a short task, and the person waits for it.
    ai_effort: Literal["low", "medium", "high"] = "low"

    # What a KPI may link to (owner, 20 Oct 2026, A-105, replacing DM-05):
    # "manager" - only a goal of the person's direct manager: their agreed
    # or active KPIs, the team KPIs they gave, and the lines of a scorecard
    # they enter (the CEO's JazzWorld lines, a unit CXO's unit lines).
    # "cascade" - the BRD's four-level cascade: any published scorecard line
    # or team KPI the person may see (DM-05).
    goal_parent_rule: Literal["manager", "cascade"] = "manager"

    # Check-in transcripts are encrypted, each with its own key, and that key
    # with this master key (SEC-08 *; T-15, owner, 9 Oct 2026): 32 random
    # bytes, base64. From the environment only; never in the database or the
    # repository except the development value in .env.example. Where the
    # production key lives is T-10 (secrets). Without it, transcripts can be
    # neither stored nor read. key_id names it, so it can be rotated.
    transcript_master_key: SecretStr | None = None
    transcript_key_id: str = "dev-1"

    # The voice assistant (A-86 to A-89; owner, 16 Oct 2026). ElevenLabs is
    # the speech layer; the assistant's brain is ours. "stand_in" answers by
    # written rules inside the backend (tests, and the demo without keys);
    # "anthropic" asks Claude, so the person's words and the figures the
    # assistant read for them leave Jazz's infrastructure (A-89). Keys come
    # from the environment only and are never logged, returned or stored.
    voice_provider: Literal["stand_in", "anthropic"] = "stand_in"
    # The cheapest current Claude model (owner, 16 Oct 2026: local testing).
    voice_model: str = "claude-haiku-5-5"
    # How much the model deliberates (A-90: thinking off, low effort, the
    # fastest). Settings so the evaluation can compare others (VR-4).
    # "adaptive" lets the model think when a turn needs it; it delays the
    # first words, so it is measured before it becomes the default.
    voice_thinking: Literal["disabled", "adaptive"] = "disabled"
    voice_effort: Literal["low", "medium", "high"] = "low"
    # A second model for the hard steps of a turn (A-115): after a plan for a
    # request in several parts, and when an answer is repaired. Empty: every
    # step uses voice_model (A-90, A-112 stand).
    voice_plan_model: str = ""
    # Room for one step's words and action calls; with thinking on, at
    # least 4,096 (thinking counts toward it).
    voice_max_tokens: int = 1024
    voice_timeout_s: int = 20
    # The whole turn, however many steps (F-11): past it Alex says so and
    # stops, instead of leaving the person in silence.
    voice_turn_deadline_s: float = 25.0
    # The providers' own names are read too (ANTHROPIC_API_KEY, ELEVENLABS_API_KEY).
    anthropic_api_key: SecretStr | None = Field(
        default=None,
        validation_alias=AliasChoices("PERF_ANTHROPIC_API_KEY", "ANTHROPIC_API_KEY"),
    )
    elevenlabs_api_key: SecretStr | None = Field(
        default=None,
        validation_alias=AliasChoices("PERF_ELEVENLABS_API_KEY", "ELEVENLABS_API_KEY"),
    )
    elevenlabs_agent_id: str = ""
    # Signs the short-lived voice-session token that says who is speaking.
    voice_session_secret: SecretStr | None = None
    # ElevenLabs sends this as the Bearer key when it calls our brain.
    voice_llm_secret: SecretStr | None = None

    # Where this process runs. "development": a developer's machine. "test"
    # (owner, 2 Nov 2026, A-213): the build team's OpenShift environment over
    # the made-up organisation only, open to everyone through the person
    # chooser. "production": any environment with real people data (UAT,
    # pilot, live). Anything but "development" turns on the deployment checks
    # below; a database that is not on this machine turns them on too,
    # whatever this says, so a forgotten setting fails closed.
    environment: Literal["development", "test", "production"] = "development"

    @property
    def database_conninfo(self) -> str:
        """The application database as a libpq connection string, for Procrastinate."""
        return self.database_url.replace("postgresql+psycopg://", "postgresql://", 1)

    @property
    def deployed(self) -> bool:
        """True unless this is plainly a developer's machine: environment is
        "development" AND the database is local."""
        return self.environment != "development" or not _local_database(self.database_url)

    @property
    def open_test_environment(self) -> bool:
        """The build team's test environment (A-213): "test" over made-up
        people and the made-up Microsoft 365 only. Any setting that brings in
        real data makes it an ordinary deployment again."""
        return (
            self.environment == "test"
            and self.people_source == "stand_in"
            and self.m365_source == "stand_in"
            and not any(getattr(self, name) for name in REAL_DATA_FILES)
        )

    @property
    def dev_sign_in_allowed(self) -> bool:
        """Dev sign-in (the X-Dev-Person header) works only when switched on,
        over the made-up people, on a developer's machine or in the open test
        environment. Anything else refuses it, even if PERF_DEV_SIGN_IN was
        left on by mistake."""
        return (
            self.dev_sign_in
            and self.people_source == "stand_in"
            and (not self.deployed or self.open_test_environment)
        )


# Hosts that mean "the database is on this machine" (compose's service is "db").
_LOCAL_DB_HOSTS = frozenset({"localhost", "127.0.0.1", "::1", "db"})

# Demo settings that bring real names into the made-up organisation; never
# allowed in the test environment (A-213).
REAL_DATA_FILES = (
    "stand_in_org_file",
    "demo_tour_file",
    "org_unit_names_file",
    "stand_in_pay_file",
)

# Values published in .env.example, conftest.py and playwright.config.ts. They
# are public, so a deployment that uses one has no secret at all.
PUBLIC_DEV_SECRETS = frozenset(
    {
        "ZGV2ZWxvcG1lbnQtb25seS10cmFuc2NyaXB0LWtleSE=",
        "dGVzdC1vbmx5LXRyYW5zY3JpcHQta2V5LTMyLWJ5dGU=",
        "development-only-voice-session-secret",
        "development-only-voice-llm-secret",
    }
)
MIN_DEPLOYED_SECRET_CHARS = 32


def _local_database(url: str) -> bool:
    try:
        host = make_url(url).host
    except Exception:  # noqa: BLE001 (an unreadable URL is not a local one)
        return False
    return host in _LOCAL_DB_HOSTS


def deployment_problems(settings: Settings) -> list[str]:
    """Why this configuration must not run where real data is; [] if none.
    Only checked when `settings.deployed`."""
    if not settings.deployed:
        return []
    problems: list[str] = []
    if settings.environment == "test":
        # Open to everyone (A-213), so made-up data only.
        problems.extend(
            f"PERF_{name.upper()} must be unset in the test environment (made-up data only)."
            for name in REAL_DATA_FILES
            if getattr(settings, name)
        )
    elif settings.stand_in_pay_file:
        # Made-up salaries beside real names (A-238): a developer's machine only.
        problems.append("PERF_STAND_IN_PAY_FILE is for a developer's machine only.")
    if settings.dev_sign_in and not settings.open_test_environment:
        problems.append(
            "PERF_DEV_SIGN_IN must be off outside local development and the test environment."
        )
    for name in ("transcript_master_key", "voice_session_secret", "voice_llm_secret"):
        secret: SecretStr | None = getattr(settings, name)
        if secret is None:
            continue
        value = secret.get_secret_value()
        if value in PUBLIC_DEV_SECRETS:
            problems.append(f"PERF_{name.upper()} is a published development value.")
        elif name != "transcript_master_key" and len(value) < MIN_DEPLOYED_SECRET_CHARS:
            problems.append(
                f"PERF_{name.upper()} needs at least {MIN_DEPLOYED_SECRET_CHARS} characters."
            )
    if "*" in settings.cors_origins:
        problems.append("PERF_CORS_ORIGINS must list origins, not '*'.")
    if settings.ai_provider == "openai_compatible" and not settings.ai_base_url.startswith(
        "https://"
    ):
        problems.append("PERF_AI_BASE_URL must be https outside local development.")
    return problems


def check_safe_to_start(settings: Settings | None = None) -> None:
    """Refuse to start a process whose configuration is unsafe where real data
    is (fail closed). Called when the API, the voice brain and the worker load."""
    problems = deployment_problems(settings or get_settings())
    if problems:
        raise RuntimeError("Unsafe configuration, refusing to start: " + " ".join(problems))


@lru_cache
def get_settings() -> Settings:
    return Settings()
