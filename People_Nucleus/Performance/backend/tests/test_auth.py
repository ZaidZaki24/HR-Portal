"""Dev sign-in and the session resources (docs/api_contract.md)."""

from app.platform.stand_in.people import load_org


def test_dev_sign_in_is_off_by_default(client):
    response = client.get("/api/v1/me", headers={"X-Dev-Person": "P030"})
    assert response.status_code == 401
    assert client.get("/api/v1/dev/people").status_code == 404


def test_missing_or_unknown_person_is_refused(client, dev_sign_in):
    assert client.get("/api/v1/me").status_code == 401
    assert client.get("/api/v1/me", headers={"X-Dev-Person": "NOBODY"}).status_code == 401


def test_me_returns_the_person_and_their_roles(client, dev_sign_in):
    response = client.get("/api/v1/me", headers={"X-Dev-Person": "P030"})
    assert response.status_code == 200
    assert response.json() == {
        "person_ref": "P030",
        "display_name": "Rabia Anwar",
        "roles": ["employee", "hrbp"],
        "entity_ref": "JAZZWORLD",
        "unit_ref": "FN-HR",
        "unit_name": "People & Organisation",
        "manager_ref": "P002",
        "reporting_line": [
            {
                "person_ref": "P002",
                "display_name": "Bilal Siddiqui",
                "unit_name": "People & Organisation",
                "titles": ["Manager"],
            },
            {
                "person_ref": "P001",
                "display_name": "Ayesha Rahman",
                "unit_name": "Office of the Group CEO",
                "titles": ["CEO"],
            },
        ],
        "leads_units": [],
        "sees_scorecards": True,
        "has_scorecards": False,
    }


def test_the_reporting_line_runs_to_the_top_nearest_first(client, dev_sign_in):
    response = client.get("/api/v1/me", headers={"X-Dev-Person": "P012"})
    line = [p["display_name"] for p in response.json()["reporting_line"]]
    assert line == ["Fatima Zaidi", "Usman Tariq", "Omar Farooq", "Ayesha Rahman"]


def test_the_top_of_the_organisation_has_no_line_above(client, dev_sign_in):
    response = client.get("/api/v1/me", headers={"X-Dev-Person": "P001"})
    assert response.json()["reporting_line"] == []


def test_dev_people_lists_everyone_with_roles(client, dev_sign_in):
    response = client.get("/api/v1/dev/people")
    assert response.status_code == 200
    people = {p["person_ref"]: p for p in response.json()}
    assert set(people) == {p.ref for p in load_org().people}
    assert people["P013"]["display_name"] == "زینب حسین"  # Urdu text survives the round trip
    assert people["P001"]["roles"] == ["employee", "group_ceo", "line_manager", "skip_level"]


def test_health_needs_no_sign_in(client):
    assert client.get("/api/v1/health/live").status_code == 200


def test_dev_access_shows_what_the_policy_allows(client, dev_sign_in):
    response = client.get("/api/v1/dev/access", headers={"X-Dev-Person": "P011"})
    assert response.status_code == 200
    body = response.json()
    assert [p["person_ref"] for p in body["goals_people"]] == ["P011", "P012", "P013"]
    assert body["goals_everyone"] is False
    assert body["scorecard_units"] == [{"unit_ref": "SBU-JAZZCASH", "unit_name": "JazzCash"}]

    ceo = client.get("/api/v1/dev/access", headers={"X-Dev-Person": "P001"}).json()
    assert ceo["goals_everyone"] is True
    assert len(ceo["goals_people"]) == len(load_org().people)


def test_dev_access_is_hidden_when_dev_sign_in_is_off(client):
    response = client.get("/api/v1/dev/access", headers={"X-Dev-Person": "P011"})
    assert response.status_code == 404
