"""
Which area people open from the Nucleus home page (Admin Console → Hub visits).

Covers: a click on each area is recorded with who, role and when; clicks on an
area that isn't open yet are kept and marked; unknown areas are ignored; the
admin table totals per area and per person; old clicks fall outside the
period; the clicks show in the admin Logs; managers may record clicks; the
admin table is admin only; the middleware doesn't log the click twice.

Run:  python tests/test_hub_visits.py
"""
import os
import sys
import tempfile
import traceback
from datetime import datetime, timedelta, timezone

os.environ["DB_BACKEND"] = "local"
os.environ["SQLITE_PATH"] = os.path.join(tempfile.mkdtemp(), "hub.db")
os.environ["LLM_USAGE_ENABLED"] = "false"
sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from app.core import config  # noqa: E402
from app.core.utils import to_dynamo  # noqa: E402
from app.db import facade as db  # noqa: E402
from app.modules.activity import house, hub_visits, service as activity  # noqa: E402

T = "tenant_hub"
HR = {"role": "hr", "email": "hina@jazz.com.pk", "name": "Hina", "tenant_id": T}
EMP = {"role": "employee", "email": "eman@jazz.com.pk", "name": "Eman", "tenant_id": T}
LM = {"role": "line_manager", "email": "laila@jazz.com.pk", "name": "Laila", "tenant_id": T}


def setup():
    hub_visits.record(HR, T, "ta")
    hub_visits.record(HR, T, "off")
    hub_visits.record(EMP, T, "el")
    hub_visits.record(EMP, T, "pm", soon=True)
    hub_visits.record(LM, T, "ta")
    assert hub_visits.record(LM, T, "nowhere") is False
    old = (datetime.now(timezone.utc) - timedelta(days=40)).isoformat()
    db.put(config.T_ACTIVITY_LOGS, to_dynamo({"tenant_id": T, "sk": f"{old}#old", "at": old, "action": "hub_opened",
                                              "actor_name": "Old", "actor_role": "hr", "message": "Opened",
                                              "meta": {"pillar": "ta", "pillar_label": "Talent Acquisition"}}))


def test_each_click_is_recorded_with_who_and_where():
    v = hub_visits.visits(T, 7)
    assert v["total"] == 5
    first = v["visits"][-1]
    assert (first["name"], first["role_label"], first["area_label"]) == ("Hina", "HR / HRBP", "Talent Acquisition")
    pm = next(x for x in v["visits"] if x["area"] == "pm")
    assert pm["soon"] is True and pm["role_label"] == "Employee"


def test_totals_per_area_and_person():
    v = hub_visits.visits(T, 7)
    by = {a["area"]: a for a in v["by_area"]}
    assert (by["ta"]["opens"], by["ta"]["people"]) == (2, 2)
    assert by["off"]["opens"] == 1 and by["el"]["opens"] == 1 and by["pm"]["opens"] == 1
    people = {p["email"]: p for p in v["people"]}
    assert people["hina@jazz.com.pk"]["areas"] == {"Talent Acquisition": 1, "Offboarding Journey": 1}


def test_old_clicks_fall_outside_the_period():
    assert hub_visits.visits(T, 7)["total"] == 5
    assert hub_visits.visits(T, 90)["total"] == 6


def test_clicks_show_in_the_admin_logs():
    evs = [e for e in house.activity(T)["events"] if e["action"] == "hub_opened"]
    assert evs and evs[0]["action_label"] == "Opened an area from the home page"
    assert any("Offboarding Journey" in e["message"] for e in evs)


def test_managers_may_record_and_the_click_is_not_logged_twice():
    from app.modules.talent_acquisition import scope
    assert scope.gate(LM, "POST", "/me/hub-open") is None
    before = len(list(db.tenant_query(config.T_ACTIVITY_LOGS, T)))
    activity.record_from_request(HR, "POST", "/me/hub-open")     # the middleware's catch-all
    assert len(list(db.tenant_query(config.T_ACTIVITY_LOGS, T))) == before


def test_admin_table_is_admin_only():
    from app.core import auth
    from app.modules.activity import router
    route = next(r for r in router.router.routes if getattr(r, "path", "") == "/admin/hub-visits")
    assert auth.current_super_admin in [d.call for d in route.dependant.dependencies]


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
