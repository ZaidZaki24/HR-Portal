"""Errors as problem details (docs/api_contract.md "Errors"), and the sample form
the web app's form pattern is checked against."""

import pytest
from fastapi.testclient import TestClient

from app.main import app
from app.platform.problems import MEDIA_TYPE, field_code, field_message, field_path

GOOD_FORM = {
    "name": "Grow JazzCash active wallets",
    "kpi_type": "quant_up",
    "target": "12.5",
    "weight_percent": "25",
    "due_date": "2027-12-31",
    "reason": "First draft for 2027",
}


def check(client, body, person="P011"):
    return client.post("/api/v1/dev/form-check", json=body, headers={"X-Dev-Person": person})


def test_http_errors_are_problems(client):
    response = client.get("/api/v1/me", headers={"X-Dev-Person": "P030"})
    assert response.status_code == 401
    assert response.headers["content-type"] == MEDIA_TYPE
    assert response.json() == {
        "type": "about:blank",
        "title": "Unauthorized",
        "status": 401,
        "detail": "Sign-in is not available",
        "code": "not_signed_in",
        "errors": [],
    }


def test_hidden_dev_resources_are_plain_not_found(client):
    response = client.get("/api/v1/dev/people")
    assert response.status_code == 404
    assert response.json()["code"] == "not_found"
    assert response.json()["detail"] is None  # nothing that reveals what is there


def test_unknown_path_is_a_problem(client):
    response = client.get("/api/v1/nowhere")
    assert response.status_code == 404
    assert response.headers["content-type"] == MEDIA_TYPE


def test_schema_errors_list_each_field(client, dev_sign_in):
    response = check(client, {**GOOD_FORM, "name": "   ", "kpi_type": "sideways", "target": "lots"})
    assert response.status_code == 422
    assert response.headers["content-type"] == MEDIA_TYPE
    body = response.json()
    assert body["code"] == "validation_failed"
    assert {e["field"]: e["code"] for e in body["errors"]} == {
        "name": "missing",  # blank after trimming counts as missing
        "kpi_type": "literal_error",
        "target": "decimal_parsing",
    }
    messages = {e["field"]: e["message"] for e in body["errors"]}
    assert messages["name"] == "Required."
    assert messages["target"] == "Enter a number."


def test_missing_fields_are_reported_by_name(client, dev_sign_in):
    response = check(client, {"kpi_type": "milestone"})
    fields = {e["field"]: e["code"] for e in response.json()["errors"]}
    assert fields == {"name": "missing", "weight_percent": "missing", "reason": "missing"}


def test_rule_errors_have_the_same_shape(client, dev_sign_in):
    response = check(client, {**GOOD_FORM, "weight_percent": "45"})
    assert response.status_code == 422
    body = response.json()
    assert body["code"] == "weight_out_of_range"
    assert body["errors"] == [
        {
            "field": "weight_percent",
            "code": "weight_out_of_range",
            "message": "Weight must be between 5% and 40%.",
        }
    ]


@pytest.mark.parametrize("weight", ["5", "40", "17.5"])
def test_weights_at_and_inside_the_limits_pass(client, dev_sign_in, weight):
    assert check(client, {**GOOD_FORM, "weight_percent": weight}).status_code == 200


def test_a_good_form_is_echoed_with_decimals_as_strings(client, dev_sign_in):
    response = check(client, {**GOOD_FORM, "name": "  Urdu: زیادہ صارفین  "})
    assert response.status_code == 200
    body = response.json()
    assert body["name"] == "Urdu: زیادہ صارفین"
    assert body["target"] == "12.5"
    assert body["weight_percent"] == "25"


def test_form_check_needs_sign_in_and_dev_tools(client, dev_sign_in):
    assert client.post("/api/v1/dev/form-check", json=GOOD_FORM).status_code == 401


def test_form_check_is_hidden_when_dev_sign_in_is_off(client):
    assert check(client, GOOD_FORM).status_code == 404
    assert check(client, {"name": ""}).status_code == 404  # not 422: the body is never read


def test_sign_in_is_checked_before_the_body(client, dev_sign_in):
    response = client.post("/api/v1/dev/form-check", json={"name": ""})
    assert response.status_code == 401


def test_a_body_that_is_not_json_belongs_to_no_field(client, dev_sign_in):
    response = client.post(
        "/api/v1/dev/form-check",
        content=b'{"name": ',
        headers={"X-Dev-Person": "P011", "Content-Type": "application/json"},
    )
    assert response.status_code == 422
    assert response.json()["errors"] == [
        {"field": "", "code": "json_invalid", "message": "The request is not valid JSON."}
    ]


@pytest.mark.parametrize("number", ["NaN", "Infinity", "-inf"])
def test_numbers_must_be_finite(client, dev_sign_in, number):
    response = check(client, {**GOOD_FORM, "weight_percent": number})
    assert response.status_code == 422
    assert response.json()["errors"][0]["message"] == "Enter a number."


def test_too_short_text_is_not_called_required():
    error = {"type": "string_too_short", "loc": ("body", "x"), "ctx": {"min_length": 3}}
    assert field_message(error) == "Too short: at least 3 characters."
    assert field_code(error) == "string_too_short"
    blank = {**error, "ctx": {"min_length": 1}}
    assert (field_message(blank), field_code(blank)) == ("Required.", "missing")


def test_unexpected_errors_reveal_nothing():
    def broken():
        raise RuntimeError("database password is hunter2")

    app.add_api_route("/api/v1/test-broken", broken)
    try:
        response = TestClient(app, raise_server_exceptions=False).get("/api/v1/test-broken")
    finally:
        app.router.routes.pop()
    assert response.status_code == 500
    assert response.headers["content-type"] == MEDIA_TYPE
    assert response.json()["code"] == "internal_error"
    assert "hunter2" not in response.text


@pytest.mark.parametrize(
    ("loc", "path"),
    [
        (("body", "name"), "name"),
        (("body", "content", "target"), "content.target"),
        (("body", "lines", 0, "weight"), "lines.0.weight"),
        (("query", "limit"), "query.limit"),
    ],
)
def test_field_paths(loc, path):
    assert field_path(loc) == path


def test_openapi_documents_problems_on_every_route():
    schema = app.openapi()
    for path, operations in schema["paths"].items():
        for method, operation in operations.items():
            content = operation["responses"]["4XX"]["content"]
            assert list(content) == [MEDIA_TYPE], (method, path)
