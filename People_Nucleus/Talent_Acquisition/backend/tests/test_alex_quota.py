"""
Alex's daily allowance per person (Admin Console → "Alex usage & limits").

Covers: each role's default allowance; a turn is counted and the next one past
the allowance is refused with a plain message; voice is counted separately
from text; an admin's per-person override (more, less, switched off); admins
unlimited; a new day starts from zero; the emergency staff sign-in (a national
ID, no email) is never stored; the admin view lists people with today's use
against their allowance; bad input is refused; the admin endpoints are admin
only and employees may use Alex.

No network; a throwaway SQLite file.

Run:  python tests/test_alex_quota.py
"""
import os
import sys
import tempfile
import traceback
from datetime import datetime, timedelta, timezone

os.environ["DB_BACKEND"] = "local"
os.environ["SQLITE_PATH"] = os.path.join(tempfile.mkdtemp(), "quota.db")
os.environ["LLM_USAGE_ENABLED"] = "false"
sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from fastapi import HTTPException  # noqa: E402

from app.core import config  # noqa: E402
from app.core.utils import to_dynamo  # noqa: E402
from app.db import facade as db  # noqa: E402
from app.modules.copilot import quota  # noqa: E402

T = "tenant_quota"
EMP = {"role": "employee", "email": "eman@jazz.com.pk", "name": "Eman"}
LM = {"role": "line_manager", "email": "laila@jazz.com.pk", "name": "Laila"}
HOD = {"role": "hod", "email": "hamid@jazz.com.pk", "name": "Hamid"}
HR = {"role": "hr", "email": "hina@jazz.com.pk", "name": "Hina"}
ADMIN = {"role": "admin", "email": "zaid@jazz.com.pk", "name": "Zaid"}


def setup():
    db.put(config.T_TENANTS, to_dynamo({"tenant_id": T, "name": "Test"}))


def refused(fn) -> HTTPException:
    try:
        fn()
    except HTTPException as exc:
        return exc
    raise AssertionError("expected a refusal")


def test_role_defaults():
    lim = {g: quota.limit_for(T, "x@jazz.com.pk", r) for g, r in
           (("employee", "employee"), ("manager", "line_manager"), ("hod", "hod"), ("hr", "hr"), ("admin", "admin"))}
    assert (lim["employee"]["text"], lim["employee"]["voice"]) == (20, 5)
    assert (lim["manager"]["text"], lim["manager"]["voice"]) == (40, 10)
    assert (lim["hod"]["text"], lim["hod"]["voice"]) == (40, 10)
    assert (lim["hr"]["text"], lim["hr"]["voice"]) == (100, 30)
    assert (lim["admin"]["text"], lim["admin"]["voice"]) == (None, None)


def test_turns_are_counted_and_the_limit_refuses_with_a_plain_message():
    quota.save(T, {"roles": {"employee": {"text": 3, "voice": 1}}})
    for i in range(3):
        left = quota.consume(T, EMP, "text")
        assert left["left"] == 2 - i
    exc = refused(lambda: quota.consume(T, EMP, "text"))
    assert exc.status_code == 429 and exc.detail["code"] == "alex_limit"
    assert "today's 3 questions" in exc.detail["message"] and "midnight" in exc.detail["message"]
    assert quota.used(T, EMP["email"])["text"] == 3, "a refused turn is not counted"


def test_voice_is_separate_from_text():
    quota.consume(T, EMP, "voice")
    exc = refused(lambda: quota.consume(T, EMP, "voice"))
    assert exc.detail["kind"] == "voice" and "answering in writing" in exc.detail["message"]
    m = quota.mine(T, EMP)
    assert m["voice"] == {"used": 1, "limit": 1, "left": 0} and m["text"]["left"] == 0


def test_admin_override_for_one_person():
    quota.save(T, {"people": {"eman@jazz.com.pk": {"text": 10, "voice": 3, "note": "Pilot user"}}})
    assert quota.consume(T, EMP, "text")["left"] == 6      # 3 used before, 10 allowed
    quota.save(T, {"people": {"laila@jazz.com.pk": {"blocked": True}}})
    exc = refused(lambda: quota.consume(T, LM, "text"))
    assert exc.status_code == 403 and "switched Alex off" in exc.detail["message"]
    # Saving people replaces the list: Eman's override is gone, the role rule applies again.
    assert quota.limit_for(T, EMP["email"], "employee")["source"] == "role"


def test_admins_are_unlimited_and_hr_has_its_own_allowance():
    for _ in range(150):
        quota.consume(T, ADMIN, "text")
    assert quota.used(T, ADMIN["email"])["text"] == 150
    assert quota.consume(T, HR, "text")["left"] == 99


def test_a_new_day_starts_from_zero():
    yesterday = quota.today(datetime.now(timezone.utc) - timedelta(days=1))
    db.put(config.T_LLM_USAGE, to_dynamo({"pk": f"quota#{T}#{yesterday}", "sk": HOD["email"], "text": 40, "role": "hod"}))
    assert quota.consume(T, HOD, "text")["left"] == 39
    assert quota.resets_at() > datetime.now(timezone.utc).isoformat()


def test_emergency_sign_in_is_never_stored():
    cnic = {"role": "admin", "sub": "3520212345671"}
    assert quota.consume(T, cnic, "text")["limit"] is None
    rows = db.partition_query(config.T_LLM_USAGE, f"quota#{T}#{quota.today()}")
    assert not any("3520212345671" in str(r) for r in rows)


def test_admin_view_lists_people_against_their_allowance():
    v = quota.usage(T, 1)
    by = {p["email"]: p for p in v["people"]}
    assert by["eman@jazz.com.pk"]["today"] == {"text": 4, "voice": 1}
    assert by["eman@jazz.com.pk"]["group_label"] == "Employees"
    assert by["laila@jazz.com.pk"]["blocked"] is True
    assert by["zaid@jazz.com.pk"]["limit"]["text"] is None
    assert v["totals"]["people"] >= 4 and v["settings"]["roles"]["hr"]["text"] == 100
    week = quota.usage(T, 7)
    assert {p["email"]: p for p in week["people"]}["hamid@jazz.com.pk"]["period"]["text"] == 41


def test_bad_limits_are_refused():
    for bad in (-1, "lots"):
        try:
            quota.save(T, {"roles": {"employee": {"text": bad}}})
        except ValueError:
            continue
        raise AssertionError(f"accepted {bad!r}")
    s = quota.save(T, {"roles": {"employee": {"text": "unlimited"}}})
    assert s["roles"]["employee"]["text"] is None


def test_endpoints_admin_only_and_employees_may_use_alex():
    from app.core import auth
    from app.modules.copilot import router
    for path in ("/admin/alex-usage", "/admin/alex-limits"):
        route = next(r for r in router.router.routes if getattr(r, "path", "") == path)
        assert auth.current_super_admin in [d.call for d in route.dependant.dependencies], path
    for path in ("/copilot/alex", "/copilot/tts", "/copilot/limits/me"):
        route = next(r for r in router.router.routes if getattr(r, "path", "") == path)
        assert router.alex_user in [d.call for d in route.dependant.dependencies], path

    class Req:  # alex_user reads the token through auth helpers; stub them
        pass
    saved = auth.decode_token, auth.request_token
    try:
        auth.request_token = lambda request, *a, **k: "t"
        for role, ok in (("employee", True), ("line_manager", True), ("admin", True), ("candidate", False)):
            auth.decode_token = lambda token, *a, _r=role, **k: {"role": _r, "email": "a@jazz.com.pk"}
            try:
                router.alex_user(Req())
                assert ok, role
            except HTTPException:
                assert not ok, role
    finally:
        auth.decode_token, auth.request_token = saved


if __name__ == "__main__":
    setup()
    tests = [(n, f) for n, f in globals().items() if n.startswith("test_") and callable(f)]
    failed = 0
    for name, fn in tests:
        try:
            fn()
            print(f"  PASS  {name}")
        except Exception as exc:  # noqa: BLE001
            failed += 1
            traceback.print_exc()
            print(f"  FAIL  {name}: {type(exc).__name__}: {exc}")
    print(f"\n  {len(tests) - failed}/{len(tests)} passed")
    sys.exit(1 if failed else 0)
