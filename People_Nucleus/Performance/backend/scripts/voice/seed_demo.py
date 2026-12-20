"""Made-up demo data for the voice assistant and the organisation graph, in
one plan year, entered through the running API exactly as people would
(dev sign-in). Nothing real: the made-up organisation only.

    python scripts/voice/seed_demo.py            # plan year 2039, API on localhost:8000
    python scripts/voice/seed_demo.py --year 2041

Years from 2030 on are test years: `python -m app.platform.stand_in
clear-test-years` removes them (the browser tests do so before every run).

What it makes, in JazzCash: a published SBU scorecard (Merchant growth 70%,
Credit quality 30%); Fatima Zaidi's own KPIs and a team KPI she gives to Ali
Raza and Zainab; Ali's KPIs, agreed, with monthly progress. Then, as Fatima:
"Give me my brief", "How is Ali Raza doing?".
"""

import argparse
import json
import sys
import urllib.error
import urllib.request
import uuid

CXO, HEAD, MANAGER, ALI, ZAINAB = "P004", "P010", "P011", "P012", "P013"


class Api:
    def __init__(self, base: str) -> None:
        self.base = base.rstrip("/")

    def __call__(self, person: str, method: str, path: str, body: dict | None = None) -> dict:
        request = urllib.request.Request(  # noqa: S310 (a local development address)
            f"{self.base}{path}",
            data=json.dumps(body).encode("utf-8") if body is not None else None,
            headers={
                "X-Dev-Person": person,
                "Idempotency-Key": str(uuid.uuid4()),
                "Content-Type": "application/json",
            },
            method=method,
        )
        try:
            with urllib.request.urlopen(request, timeout=30) as response:  # noqa: S310
                return json.loads(response.read().decode("utf-8") or "{}")
        except urllib.error.HTTPError as error:
            sys.exit(f"{method} {path} answered {error.code}: {error.read().decode()[:300]}")


def main() -> None:
    parser = argparse.ArgumentParser(description="Demo data for the voice assistant")
    parser.add_argument("--year", type=int, default=2039)
    parser.add_argument("--api", default="http://localhost:8000/api/v1")
    args = parser.parse_args()
    api, year = Api(args.api), args.year

    card = api(
        CXO,
        "POST",
        "/scorecards",
        {
            "plan_year": year,
            "type": "SBU",
            "owner_unit_ref": "SBU-JAZZCASH",
            "name": f"JazzCash {year}",
        },
    )
    for name, weight in (("Merchant growth", "70"), ("Credit quality", "30")):
        api(
            CXO,
            "POST",
            f"/scorecards/{card['id']}/lines",
            {"kpi_name": name, "weight_percent": weight},
        )
    lines = api(CXO, "POST", f"/scorecards/{card['id']}/publish")["lines"]
    growth, credit = lines[0]["id"], lines[1]["id"]

    def kpi(person: str, content: dict, parent: str) -> str:
        content = {**content, "parent": {"type": "scorecard_line", "id": parent}}
        body = {"plan_year": year, "submit": True, "content": content}
        return api(person, "POST", "/perf/kpis", body)["id"]

    def agree(manager: str, kpi_id: str) -> None:
        api(manager, "POST", f"/perf/kpis/{kpi_id}/agree", {})

    def progress(person: str, kpi_id: str, month: int, actual: str, confidence: str) -> None:
        api(
            person,
            "PUT",
            f"/perf/kpis/{kpi_id}/progress/{year}-{month:02d}-01",
            {"confidence": confidence, "actual": actual},
        )

    punjab = kpi(
        MANAGER,
        {
            "kpi_type": "quant_up",
            "name": "Grow active merchants in Punjab",
            "target": "1200",
            "unit": "merchants",
            "weight_percent": "30",
        },
        growth,
    )
    agree(HEAD, punjab)
    progress(MANAGER, punjab, 1, "520", "on_track")
    progress(MANAGER, punjab, 2, "760", "on_track")
    churn = kpi(
        MANAGER,
        {
            "kpi_type": "quant_down",
            "name": "Keep merchant churn down",
            "target": "4",
            "unit": "%",
            "weight_percent": "20",
        },
        credit,
    )
    agree(HEAD, churn)
    progress(MANAGER, churn, 2, "5", "at_risk")

    team = api(
        MANAGER,
        "POST",
        "/perf/team-kpis",
        {
            "plan_year": year,
            "assign_scope": "line",
            "parent_line_id": growth,
            "content": {
                "kpi_type": "quant_up",
                "name": "Lahore merchant activations",
                "target": "400",
                "unit": "merchants",
            },
        },
    )
    given = api(
        MANAGER,
        "POST",
        f"/perf/team-kpis/{team['id']}/give",
        {"person_refs": [ALI, ZAINAB], "weight_percent": "25"},
    )
    for created in given.get("created", []):
        if created["person"]["person_ref"] == ALI:
            agree(MANAGER, created["kpi_id"])
            progress(ALI, created["kpi_id"], 2, "260", "on_track")

    onboard = kpi(
        ALI,
        {
            "kpi_type": "quant_up",
            "name": "Onboard new merchants in Lahore",
            "target": "400",
            "unit": "merchants",
            "weight_percent": "20",
        },
        growth,
    )
    agree(MANAGER, onboard)
    progress(ALI, onboard, 1, "180", "on_track")
    progress(ALI, onboard, 2, "310", "on_track")
    payouts = kpi(
        ALI,
        {
            "kpi_type": "quant_down",
            "name": "Cut failed merchant payouts",
            "target": "2",
            "unit": "%",
            "weight_percent": "15",
        },
        credit,
    )
    agree(MANAGER, payouts)
    progress(ALI, payouts, 2, "2.5", "at_risk")
    # Waiting for Fatima: something for "what's waiting for me?".
    kpi(
        ZAINAB,
        {
            "kpi_type": "quant_up",
            "name": "Sign merchants in Faisalabad",
            "target": "150",
            "unit": "merchants",
            "weight_percent": "20",
        },
        growth,
    )
    print(f"Demo data for {year} is in. Open the app with ?year={year}.")


if __name__ == "__main__":
    main()
