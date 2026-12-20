"""
HRBP / TA division-scoped RBAC.

HRBP and TA are a hardcoded roster per division (config.HRBP_BY_DIVISION /
TA_BY_DIVISION). Each must see and act on ONLY their own division(s)' hiring,
while HR / admin see everything. This checks the roster matches the owner's spec
and that scope.py makes the right per-division access decision.

Run:  python tests/test_rbac_divisions.py
"""
import os
import sys

os.environ.setdefault("JWT_SECRET_KEY", "x" * 32)
sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from app.core import config
from app.modules.talent_acquisition import scope


def REQ(division):
    return {"division": division, "job_id": "j1"}


def test_roster_matches_owner_spec():
    assert len(config.TA_DIVISIONS) == 13
    assert config.HRBP_BY_DIVISION["Jazz GSM"] == ["amreen.khan@jazz.com.pk", "amna.ali@jazz.com.pk"]
    assert config.HRBP_BY_DIVISION["JLV"] == ["amreen.khan@jazz.com.pk", "amna.ali@jazz.com.pk"]
    assert "TPL" not in config.HRBP_BY_DIVISION            # TPL has no HRBP
    assert config.HRBP_BY_DIVISION["JazzCash"] == ["ali.ashraf4@jazz.com.pk"]
    assert config.HRBP_BY_DIVISION["Enterprise Solutions"] == ["sarah.ayaz@jazz.com.pk", "khadija.nasir@jazz.com.pk"]
    assert config.TA_BY_DIVISION["TPL"] == ["kamran.mustafa1@jazz.com.pk"]
    assert config.TA_BY_DIVISION["AI"] == ["quratulain.zareen@jazz.com.pk"]
    assert set(config.TA_BY_DIVISION["Finance"]) == {
        "salman.ghani@jazz.com.pk", "fahad.syed@jazz.com.pk", "humaira.yaseen@jazz.com.pk"}


def test_hrbp_single_division():
    me = {"role": "hrbp", "email": "ali.ashraf4@jazz.com.pk"}   # JazzCash only
    assert scope.my_divisions(me) == {"JazzCash"}
    assert scope.is_division_scoped(me) and not scope.is_scoped(me) and scope.restricted(me)
    assert scope.can_see_requisition(me, REQ("JazzCash")) is True
    assert scope.can_see_requisition(me, REQ("Finance")) is False
    assert scope.can_see_requisition(me, REQ("Technology")) is False


def test_hrbp_multi_division():
    me = {"role": "hrbp", "email": "amna.ali@jazz.com.pk"}
    assert scope.my_divisions(me) == {
        "Jazz GSM", "JLV", "Teknosys", "Legal Affairs", "Strategy",
        "Ethics & Compliance", "Corporate & Regulatory Affairs"}
    assert scope.can_see_requisition(me, REQ("Jazz GSM")) is True
    assert scope.can_see_requisition(me, REQ("Technology")) is False   # not amna's division


def test_ta_scoped():
    me = {"role": "ta", "email": "quratulain.zareen@jazz.com.pk"}
    assert scope.my_divisions(me) == {
        "Technology", "AI", "JazzCash", "Teknosys", "Legal Affairs",
        "Strategy", "Ethics & Compliance", "Corporate & Regulatory Affairs"}
    assert scope.can_see_requisition(me, REQ("AI")) is True
    assert scope.can_see_requisition(me, REQ("Enterprise Solutions")) is False   # Salman/Fahad/Humaira


def test_hr_and_admin_unscoped():
    for role in ("hr", "admin"):
        me = {"role": role, "email": "someone@jazz.com.pk"}
        assert not scope.is_division_scoped(me)
        assert scope.can_see_requisition(me, REQ("Finance")) is True
        assert scope.can_see_requisition(me, REQ("JazzCash")) is True


def test_unknown_or_missing_division_denied_for_scoped():
    me = {"role": "hrbp", "email": "amna.ali@jazz.com.pk"}
    assert scope.can_see_requisition(me, REQ("")) is False
    assert scope.can_see_requisition(me, REQ("Not A Division")) is False
    assert scope.can_see_requisition(me, None) is False


if __name__ == "__main__":
    tests = [v for k, v in sorted(globals().items()) if k.startswith("test_") and callable(v)]
    for fn in tests:
        fn()
        print("ok", fn.__name__)
    print(f"\n{len(tests)} passed")
