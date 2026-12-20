"""Errors as problem details (RFC 9457, docs/api_contract.md "Errors").

Every error answer has the same body, served as application/problem+json:

    {"type": "about:blank", "title": "Unprocessable Content", "status": 422,
     "detail": "Some answers need changing.", "code": "validation_failed",
     "errors": [{"field": "weight", "code": "weight_out_of_range",
                 "message": "Weight must be between 5% and 40%."}]}

`code` is stable and is what clients branch on; `title` and `detail` are for
people. `errors` lists problems with single fields, by the field's path in the
request body ("content.target"), so a form can show each one beside its field.
Schema errors (a missing or malformed field) and rule errors (a weight outside
its limits) arrive in the same shape.

Routes raise `ProblemError` for rule errors. `HTTPException` still works and is
turned into a problem with a code derived from its status.
"""

from http import HTTPStatus
from typing import Any

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from pydantic import BaseModel
from starlette.exceptions import HTTPException as StarletteHTTPException

MEDIA_TYPE = "application/problem+json"


class FieldError(BaseModel):
    # Path in the request body, dot-separated: "content.target", "lines.0.weight";
    # "" when the problem is with the body as a whole.
    field: str
    code: str
    message: str


class Problem(BaseModel):
    type: str = "about:blank"
    title: str
    status: int
    detail: str | None = None
    code: str
    errors: list[FieldError] = []


class ProblemError(Exception):
    """Raise from a route to answer with a problem, e.g.

    raise ProblemError(422, "weight_out_of_range", "...", errors=[FieldError(...)])
    """

    def __init__(
        self,
        status: int,
        code: str,
        detail: str | None = None,
        errors: list[FieldError] | None = None,
    ) -> None:
        super().__init__(detail or code)
        self.status = status
        self.code = code
        self.detail = detail
        self.errors = errors or []


# For OpenAPI: every route may answer any 4xx with a Problem. FastAPI then
# leaves out its default 422 schema.
PROBLEM_RESPONSES: dict[int | str, dict[str, Any]] = {
    "4XX": {"model": Problem, "content": {MEDIA_TYPE: {}}, "description": "Problem details"},
}

# Codes for errors raised as HTTPException, by status.
_STATUS_CODES = {
    400: "bad_request",
    401: "not_signed_in",
    403: "forbidden",
    404: "not_found",
    405: "method_not_allowed",
    409: "conflict",
    412: "stale_version",
    422: "validation_failed",
    429: "too_many_requests",
}

# Plain-English messages for the pydantic error types the API's shapes can
# produce. Anything else falls back to pydantic's own message.
_FIELD_MESSAGES = {
    "missing": "Required.",
    "string_too_short": "Too short: at least {min_length} characters.",
    "string_too_long": "Too long: at most {max_length} characters.",
    "literal_error": "Choose one of the options.",
    "enum": "Choose one of the options.",
    "decimal_parsing": "Enter a number.",
    "decimal_type": "Enter a number.",
    "decimal_max_places": "Use at most {decimal_places} decimal places.",
    "decimal_max_digits": "Too many digits.",
    "finite_number": "Enter a number.",
    "date_from_datetime_parsing": "Enter a date.",
    "date_parsing": "Enter a date.",
    "date_type": "Enter a date.",
    "int_parsing": "Enter a whole number.",
    "bool_parsing": "Choose yes or no.",
    "greater_than_equal": "Must be at least {ge}.",
    "less_than_equal": "Must be at most {le}.",
}


def problem_response(problem: Problem, headers: dict[str, str] | None = None) -> JSONResponse:
    return JSONResponse(
        problem.model_dump(mode="json"),
        status_code=problem.status,
        media_type=MEDIA_TYPE,
        headers=headers,
    )


def _title(status: int) -> str:
    try:
        return HTTPStatus(status).phrase
    except ValueError:
        return "Error"


def field_path(loc: tuple[int | str, ...]) -> str:
    """("body", "content", "target") -> "content.target". Query and header
    parameters keep their source: ("query", "limit") -> "query.limit"."""
    parts = list(loc[1:] if loc and loc[0] == "body" else loc)
    return ".".join(str(p) for p in parts)


def _is_blank_required(error: dict[str, Any]) -> bool:
    """An empty required string, which is reported like an absent one."""
    return error["type"] == "string_too_short" and (error.get("ctx") or {}).get("min_length") == 1


def field_message(error: dict[str, Any]) -> str:
    if _is_blank_required(error):
        return _FIELD_MESSAGES["missing"]
    template = _FIELD_MESSAGES.get(error["type"])
    if template is None:
        return str(error.get("msg", "Not valid."))
    try:
        return template.format(**(error.get("ctx") or {}))
    except (KeyError, IndexError):
        return str(error.get("msg", "Not valid."))


def field_code(error: dict[str, Any]) -> str:
    if _is_blank_required(error):
        return "missing"
    return str(error["type"])


async def _problem_error(_: Request, exc: ProblemError) -> JSONResponse:
    return problem_response(
        Problem(
            title=_title(exc.status),
            status=exc.status,
            detail=exc.detail,
            code=exc.code,
            errors=exc.errors,
        )
    )


async def _validation_error(_: Request, exc: RequestValidationError) -> JSONResponse:
    errors = [
        # A body that is not JSON at all belongs to no field (pydantic puts the
        # character position where the field would be).
        FieldError(field="", code="json_invalid", message="The request is not valid JSON.")
        if e["type"] == "json_invalid"
        else FieldError(
            field=field_path(tuple(e["loc"])), code=field_code(e), message=field_message(e)
        )
        for e in exc.errors()
    ]
    return problem_response(
        Problem(
            title=_title(422),
            status=422,
            detail="Some answers need changing.",
            code="validation_failed",
            errors=errors,
        )
    )


async def _unexpected_error(_: Request, exc: Exception) -> JSONResponse:
    # Nothing about the failure is sent; it is in the server log.
    return problem_response(Problem(title=_title(500), status=500, code="internal_error"))


async def _http_error(_: Request, exc: StarletteHTTPException) -> JSONResponse:
    title = _title(exc.status_code)
    detail = exc.detail if isinstance(exc.detail, str) and exc.detail != title else None
    return problem_response(
        Problem(
            title=title,
            status=exc.status_code,
            detail=detail,
            code=_STATUS_CODES.get(exc.status_code, "error"),
        ),
        headers=getattr(exc, "headers", None),
    )


def install(app: FastAPI) -> None:
    """Answer every error raised in a route as a problem."""
    app.add_exception_handler(ProblemError, _problem_error)
    app.add_exception_handler(RequestValidationError, _validation_error)
    app.add_exception_handler(StarletteHTTPException, _http_error)
    app.add_exception_handler(Exception, _unexpected_error)

    # FastAPI files PROBLEM_RESPONSES' schema under application/json; move it to
    # the media type the API actually sends.
    build_openapi = app.openapi

    def openapi() -> dict[str, Any]:
        if app.openapi_schema is None:
            for operations in build_openapi()["paths"].values():
                for operation in operations.values():
                    content = operation.get("responses", {}).get("4XX", {}).get("content", {})
                    if "application/json" in content:
                        content[MEDIA_TYPE] = content.pop("application/json")
        return app.openapi_schema or build_openapi()

    app.openapi = openapi  # type: ignore[method-assign]
