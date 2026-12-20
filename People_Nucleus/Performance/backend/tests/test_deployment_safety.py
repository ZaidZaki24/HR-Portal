"""Fail-closed deployment checks (security review, 17 Oct 2026): dev sign-in
and the published development secrets can never work where real data is."""

import pytest
from pydantic import SecretStr

from app.config import (
    Settings,
    check_safe_to_start,
    deployment_problems,
    get_settings,
)
from app.platform.stand_in.__main__ import main as stand_in_main

LOCAL = "postgresql+psycopg://perf_app:x@localhost:5432/perf"
REMOTE = "postgresql+psycopg://perf_app:x@db.example.internal:5432/perf?sslmode=verify-full"
DEV_KEY = "ZGV2ZWxvcG1lbnQtb25seS10cmFuc2NyaXB0LWtleSE="


def settings(**values) -> Settings:
    return Settings(_env_file=None, **values)


def test_a_developer_machine_is_not_deployed():
    found = settings(database_url=LOCAL, dev_sign_in=True)
    assert not found.deployed
    assert found.dev_sign_in_allowed
    assert deployment_problems(found) == []


@pytest.mark.parametrize(
    "values",
    [
        {"database_url": LOCAL, "environment": "production"},
        # Forgot PERF_ENVIRONMENT: a database elsewhere still counts as deployed.
        {"database_url": REMOTE},
        {"database_url": "not a url"},
    ],
)
def test_dev_sign_in_is_refused_wherever_the_checks_apply(values):
    found = settings(dev_sign_in=True, **values)
    assert found.deployed
    assert not found.dev_sign_in_allowed
    with pytest.raises(RuntimeError, match="PERF_DEV_SIGN_IN"):
        check_safe_to_start(found)


def test_a_made_up_pay_file_is_for_a_developer_machine_only():
    # A-238: made-up salaries beside real names never leave the laptop.
    pay = {"stand_in_pay_file": "local/video/pay_records.json"}
    assert deployment_problems(settings(database_url=LOCAL, **pay)) == []
    found = settings(database_url=REMOTE, environment="production", **pay)
    with pytest.raises(RuntimeError, match="PERF_STAND_IN_PAY_FILE is for a developer's machine"):
        check_safe_to_start(found)


def test_the_test_environment_allows_dev_sign_in_over_made_up_data():
    # A-213: the build team's OpenShift environment, open to everyone.
    found = settings(
        database_url=REMOTE,
        environment="test",
        dev_sign_in=True,
        transcript_master_key=SecretStr("A" * 43 + "="),
    )
    assert found.deployed
    assert found.open_test_environment
    assert found.dev_sign_in_allowed
    assert deployment_problems(found) == []


@pytest.mark.parametrize(
    "real_data",
    [
        {"stand_in_org_file": "local/org_people_and_org.json"},
        {"demo_tour_file": "local/demo_2026.json"},
        {"org_unit_names_file": "local/unit_names.json"},
        {"stand_in_pay_file": "local/video/pay_records.json"},
    ],
)
def test_the_test_environment_refuses_any_real_data_file(real_data):
    found = settings(database_url=REMOTE, environment="test", dev_sign_in=True, **real_data)
    assert not found.open_test_environment
    assert not found.dev_sign_in_allowed
    name = next(iter(real_data)).upper()
    with pytest.raises(RuntimeError, match=f"PERF_{name} must be unset in the test environment"):
        check_safe_to_start(found)


def test_the_test_environment_keeps_every_other_check():
    found = settings(
        database_url=REMOTE,
        environment="test",
        dev_sign_in=True,
        voice_session_secret=SecretStr("development-only-voice-session-secret"),
        cors_origins=["*"],
    )
    problems = " ".join(deployment_problems(found))
    assert "PERF_VOICE_SESSION_SECRET is a published development value" in problems
    assert "PERF_CORS_ORIGINS" in problems
    assert "PERF_DEV_SIGN_IN" not in problems


def test_published_development_secrets_are_refused_when_deployed():
    found = settings(
        database_url=REMOTE,
        transcript_master_key=SecretStr(DEV_KEY),
        voice_session_secret=SecretStr("development-only-voice-session-secret"),
        voice_llm_secret=SecretStr("short-but-not-public"),
        cors_origins=["*"],
        ai_provider="openai_compatible",
        ai_base_url="http://provider.example",
    )
    problems = " ".join(deployment_problems(found))
    assert "PERF_TRANSCRIPT_MASTER_KEY is a published development value" in problems
    assert "PERF_VOICE_SESSION_SECRET is a published development value" in problems
    assert "PERF_VOICE_LLM_SECRET needs at least 32 characters" in problems
    assert "PERF_CORS_ORIGINS" in problems
    assert "PERF_AI_BASE_URL must be https" in problems


def test_a_deployment_with_its_own_secrets_starts():
    found = settings(
        database_url=REMOTE,
        transcript_master_key=SecretStr("A" * 43 + "="),
        voice_session_secret=SecretStr("s" * 40),
        voice_llm_secret=SecretStr("l" * 40),
    )
    check_safe_to_start(found)


def test_the_api_refuses_the_header_when_deployed(client, dev_sign_in, monkeypatch):
    assert client.get("/api/v1/me", headers={"X-Dev-Person": "P030"}).status_code == 200
    monkeypatch.setattr(get_settings(), "environment", "production")
    assert client.get("/api/v1/me", headers={"X-Dev-Person": "P030"}).status_code == 401
    assert client.get("/api/v1/dev/people").status_code == 404


def test_every_answer_carries_the_security_headers(client):
    response = client.get("/api/v1/health/live")
    assert response.headers["cache-control"] == "no-store"
    assert response.headers["x-content-type-options"] == "nosniff"
    assert response.headers["x-frame-options"] == "DENY"
    assert response.headers["referrer-policy"] == "no-referrer"
    assert "frame-ancestors 'none'" in response.headers["content-security-policy"]
    # Errors too.
    assert client.get("/api/v1/me").headers["cache-control"] == "no-store"


@pytest.mark.parametrize(
    "command", [["load"], ["clear-test-years"], ["run-reminders"], ["load-results", "2027"]]
)
def test_the_development_commands_refuse_a_deployed_database(command, monkeypatch, capsys):
    monkeypatch.setattr(get_settings(), "environment", "production")
    assert stand_in_main(command) == 3
    assert "refused" in capsys.readouterr().out


def test_the_test_environment_may_load_the_made_up_organisation(monkeypatch, capsys):
    from app.platform.stand_in import __main__ as cli

    # The guard is under test, not the load (which would commit into perf_test).
    monkeypatch.setattr(cli, "load_stand_in", lambda _session: (1, 2))
    monkeypatch.setattr(get_settings(), "environment", "test")
    assert stand_in_main(["load"]) == 0
    assert "access map: 2 people" in capsys.readouterr().out


def test_the_test_environment_never_loads_the_real_enable_reports(monkeypatch, capsys, tmp_path):
    # ENABLE's reports hold real people; the test environment holds made-up
    # data only (A-213). The made-up reports stay allowed (try-enable-history).
    monkeypatch.setattr(get_settings(), "environment", "test")
    assert stand_in_main(["load-enable-history", str(tmp_path)]) == 3
    assert "reads real people" in capsys.readouterr().out


def test_the_api_accepts_the_header_in_the_test_environment(client, dev_sign_in, monkeypatch):
    monkeypatch.setattr(get_settings(), "environment", "test")
    assert client.get("/api/v1/me", headers={"X-Dev-Person": "P030"}).status_code == 200
    assert client.get("/api/v1/dev/people").status_code == 200


@pytest.mark.parametrize("which", ["voice_llm_secret", "voice_session_secret"])
def test_the_voice_brain_refuses_the_published_development_secrets(which, monkeypatch):
    from fastapi.testclient import TestClient

    from app.voice import llm_app

    public = {
        "voice_llm_secret": "development-only-voice-llm-secret",
        "voice_session_secret": "development-only-voice-session-secret",
    }
    own = {"voice_llm_secret": "l" * 40, "voice_session_secret": "s" * 40}
    values = {**own, which: public[which]}
    for name, value in values.items():
        monkeypatch.setattr(get_settings(), name, SecretStr(value))
    response = TestClient(llm_app.app).post(
        "/v1/chat/completions",
        json={"messages": [{"role": "user", "content": "hi"}]},
        headers={"Authorization": f"Bearer {values['voice_llm_secret']}"},
    )
    assert response.status_code == 401
