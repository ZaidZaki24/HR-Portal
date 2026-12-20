"""The BRD's confirmed 2025 rules as a draft plan year, for development and
tests only (A-159; plain BRD sections 7, 9 and 10; Developer BRD 15 *).
Never loaded into a real year by itself: `python -m app.platform.stand_in
load-plan-year YEAR` puts them in the year given, as Rewards' made-up head
(P032), in draft.

What the BRD does not give stays empty and blocks approval: the
compa-ratio reference (X-18) and the salary-review budget (I-7). Made up
until their answers arrive, plainly marked: the grades in each bonus tier,
listed by their names (I-2; A-202), NI's amount in every tier, 1.0 salaries
(I-5; A-203, TST-12 *), and the Manifesto criteria (I-9; A-191).
"""

from typing import Any

from sqlalchemy.orm import Session

from app.platform.access import Actor
from app.platform.access_policy import AccessMapPolicy
from app.reward import plan_years

REWARDS_HEAD = "P032"


def _mix(tier: str, kind: str, **parts: str) -> dict[str, Any]:
    return {
        "tier_code": tier,
        "unit_kind": kind,
        "components": [{"component": c, "weight_percent": w} for c, w in parts.items()],
    }


RULES_2025: dict[str, dict[str, Any]] = {
    # Section 8 and 9; Developer BRD 15 *: EE 150%, ME 100%, NI a flat
    # 0.75-1.2 salaries, U nothing; U gets no increment.
    # The curve's shares (EE 20, ME 70, NI 10) are the owner's calibration
    # sketch of 5 Nov 2026, U 0; the BRD gives none (D-A). Development values.
    "rating_scale": {
        "rows": [
            {
                "code": "EE",
                "order": 1,
                "sti_multiplier_percent": "150",
                "asr_eligible": True,
                "curve_percent": "20",
            },
            {
                "code": "ME",
                "order": 2,
                "sti_multiplier_percent": "100",
                "asr_eligible": True,
                "curve_percent": "70",
            },
            {
                "code": "NI",
                "order": 3,
                "sti_flat_min_salaries": "0.75",
                "sti_flat_max_salaries": "1.2",
                "asr_eligible": True,
                "curve_percent": "10",
            },
            {
                "code": "U",
                "order": 4,
                "sti_multiplier_percent": "0",
                "asr_eligible": False,
                "curve_percent": "0",
            },
        ],
        "curve_tolerance_points": "5",
        "curve_min_people": 10,
    },
    # Section 9's 2025 targets. The grades are made up, by their names (I-2):
    # the President and the CFO are found by position (A-202).
    "sti_tiers": {
        "rows": [
            {"tier_code": "PRES", "target_percent": "80"},
            {"tier_code": "CFO", "target_percent": "80"},
            {"tier_code": "ELT", "target_percent": "65", "grades": ["ELT"]},
            {"tier_code": "L5", "target_percent": "40", "grades": ["L5"]},
            {"tier_code": "L4", "target_percent": "33", "grades": ["L4"]},
            {"tier_code": "L1_3", "target_percent": "25", "grades": ["L1", "L2", "L3"]},
        ]
    },
    # Section 9's mix; the CFO's flattened as in Developer BRD 15 *.
    "sti_mix": {
        "rows": [
            _mix("PRES", "business_unit", SBU="75", JW="25"),
            _mix("PRES", "corporate_function", JW="75", FUNCTION="25"),
            _mix("ELT", "business_unit", SBU="75", JW="25"),
            _mix("ELT", "corporate_function", JW="75", FUNCTION="25"),
            _mix("CFO", "any", JW="52.5", INDIVIDUAL="17.5", VEON_HQ="30"),
            _mix("ENTITY_ELT", "business_unit", SBU="75", INDIVIDUAL="25"),
            *(
                _mix(tier, kind, **{part: "50", "INDIVIDUAL": "50"})
                for tier in ("L5", "L4", "L1_3")
                for kind, part in (("business_unit", "SBU"), ("corporate_function", "JW"))
            ),
        ]
    },
    # Section 14's defaults D-E and D-F (A-205); NI's amount made up (I-5, A-203).
    "sti_eligibility": {
        "joiner_cutoff_month": 9,
        "joiner_cutoff_day": 30,
        "leaver_treatment": "good_leavers_pro_rata",
        "ni_amounts": [
            {"tier_code": tier, "salaries": "1.0"}
            for tier in ("PRES", "CFO", "ELT", "L5", "L4", "L1_3")
        ],
    },
    # Section 7: the confirmed slider.
    "payout_curve": {
        "below_threshold": "0",
        "at_threshold": "60",
        "at_target": "100",
        "at_stretch": "150",
    },
    # Section 10; Developer BRD 15 *: the 2026 salary-review design rules.
    "matrix_design": {
        "grade_bands": [
            {"code": "L1_L2", "grades": ["L1", "L2"]},
            {"code": "L3_L4", "grades": ["L3", "L4"]},
            {"code": "L5", "grades": ["L5"]},
        ],
        "cr_bands": [
            {"code": "below_70", "to_cr": "70"},
            {"code": "70_90", "from_cr": "70", "to_cr": "90"},
            {"code": "90_110", "from_cr": "90", "to_cr": "110"},
            {"code": "110_130", "from_cr": "110", "to_cr": "130"},
            {"code": "above_130", "from_cr": "130"},
        ],
        "floors": [
            *(
                {"grade": g, "rating": r, "min_increase_percent": p, "applies_below_cr": "110"}
                for g in ("L3", "L4", "L5")
                for r, p in (("ME", "10"), ("EE", "15"))
            ),
            {
                "grade": "L2",
                "rating": "ME",
                "min_increase_percent": "12",
                "applies_below_cr": "110",
            },
            {
                "grade": "L2",
                "rating": "EE",
                "min_increase_percent": "17",
                "applies_below_cr": "110",
            },
            {
                "grade": "L1",
                "rating": "ME",
                "min_increase_percent": "14",
                "applies_below_cr": "110",
            },
            {
                "grade": "L1",
                "rating": "EE",
                "min_increase_percent": "19",
                "applies_below_cr": "110",
            },
        ],
        "floor_exceptions": (
            "People who joined in the last quarter of the previous year (section 10; C-06)."
        ),
        "band_budget_split": [
            {"grade_band": "L1_L2", "share_percent": "43"},
            {"grade_band": "L3_L4", "share_percent": "50"},
            {"grade_band": "L5", "share_percent": "7"},
        ],
        "benchmark_max_age_months": 18,
        # A-254: the manager's limit, proposed until Rewards sets it.
        "adjustment_points": "2",
    },
    # Section 10 and section 14's defaults (A-243): MMBL runs its own review,
    # joiners by the end of the third quarter, no minimums for last-quarter
    # joiners. The effective date has no default (IN-05): set before approval.
    "asr_eligibility": {
        "joiner_cutoff_month": 9,
        "joiner_cutoff_day": 30,
        "excluded_entities": ["MMBL"],
        "floor_exempt_year": "year_before",
        "floor_exempt_from_month": 10,
        "floor_exempt_from_day": 1,
        "floor_exempt_to_month": 12,
        "floor_exempt_to_day": 31,
    },
    # Section 9: the 2025 pool at target, PKR 2,249,932,930, in paisa.
    "budgets": {
        "rows": [
            {
                "entity_ref": "JAZZWORLD",
                "type": "STI",
                "currency": "PKR",
                "amount_minor": 224_993_293_000,
            }
        ]
    },
    "rounding": {
        "mode": "half_up",
        "pkr_places": 0,
        "usd_places": 2,
        "increment_percent_places": 1,
    },
    # Made up (A-191): the Manifesto criteria wait for I-9, so these are
    # placeholders, plainly named, and the levels are A-191's example words.
    "manifesto_criteria": {
        "criteria": [
            {
                "code": "C1",
                "name": "Placeholder criterion 1",
                "description": "Stands in for a JazzWorld Manifesto criterion until I-9.",
            },
            {
                "code": "C2",
                "name": "Placeholder criterion 2",
                "description": "Stands in for a JazzWorld Manifesto criterion until I-9.",
            },
            {
                "code": "C3",
                "name": "Placeholder criterion 3",
                "description": "Stands in for a JazzWorld Manifesto criterion until I-9.",
            },
        ],
        "levels": [
            {"code": "below", "name": "Below"},
            {"code": "meets", "name": "Meets"},
            {"code": "above", "name": "Above"},
        ],
    },
    # Proposed (A-251) until Rewards sets real values: the "what" score each
    # rating expects, 10 points' margin, 3 confirmed feedback items, three
    # years running, and the length-of-service bands.
    "calibration_flags": {
        "bands": [
            {"code": "EE", "what_from": "115", "what_to": None},
            {"code": "ME", "what_from": "90", "what_to": "115"},
            {"code": "NI", "what_from": "60", "what_to": "90"},
            {"code": "U", "what_from": None, "what_to": "60"},
        ],
        "band_margin_points": "10",
        "min_feedback": 3,
        "repeat_years": 3,
        "service_bands_years": [1, 3, 5, 10],
    },
    # Proposed (A-267) until Rewards sets real values: 20 points apart in the
    # same job, grade and rating; ME and EE under a compa-ratio of 80.
    "increment_flags": {
        "cr_gap_points": "20",
        "min_group": 2,
        "low_cr_line": "80",
        "low_cr_ratings": ["EE", "ME"],
    },
}


WHY = {
    "manifesto_criteria": "Made-up placeholders until I-9, for development (A-191).",
    "sti_tiers": "The BRD's 2025 targets; grades made up until I-2, for development (A-202).",
    "sti_eligibility": "Section 14's defaults; NI made up until I-5, for development (A-203).",
    "asr_eligibility": "Section 10's and section 14's defaults; no effective date until IN-05.",
    "calibration_flags": "Proposed values until Rewards sets real ones (A-251).",
    "increment_flags": "Proposed values until Rewards sets real ones (A-267).",
}


def load(session: Session, year: int) -> int:
    """Start `year` as a draft with the 2025 rules; returns how many kinds."""
    policy = AccessMapPolicy(session)
    actor = Actor(REWARDS_HEAD, policy.roles_of(REWARDS_HEAD))
    py = plan_years.create(policy, actor, year)
    for kind, content in RULES_2025.items():
        plan_years.change_rule(
            policy,
            actor,
            py,
            kind,
            content,
            WHY.get(kind, "The BRD's confirmed 2025 rules, for development (A-159)."),
            plan_years.etag(None),
        )
    return len(RULES_2025)
