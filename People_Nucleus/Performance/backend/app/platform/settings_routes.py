"""Run-time settings resources (docs/api_contract.md, "Settings")."""

from datetime import datetime
from typing import Annotated, Literal

from fastapi import APIRouter, Depends, Header
from fastapi.responses import JSONResponse
from pydantic import BaseModel, JsonValue, StringConstraints
from sqlalchemy.orm import Session

from app.platform import runtime_settings
from app.platform.access import Action, Actor, DataClass, Resource
from app.platform.access_policy import KIND_SETTING, AccessMapPolicy
from app.platform.auth import current_actor, get_policy
from app.platform.idempotency import Idempotency, idempotency
from app.platform.models import Setting
from app.platform.people_source import get_people_directory
from app.platform.problems import ProblemError
from app.platform.runtime_settings import SettingSpec

router = APIRouter(prefix="/settings", tags=["settings"])

SETTINGS = Resource(DataClass.SETTINGS, subject_person_ref=None, unit_ref=None, kind=KIND_SETTING)


class PersonName(BaseModel):
    person_ref: str
    display_name: str


class SettingRow(BaseModel):
    """One setting (for per-entity settings, one entity's) and its value in force."""

    key: str
    scope_ref: str | None  # the entity, for per-entity settings
    scope_name: str | None
    label: str
    description: str
    basis: str  # where the starting value comes from
    input: Literal["date_range", "percent", "number", "weekdays", "dates", "on_off"]
    unit: str | None  # beside a number: "%", "working days"
    value: JsonValue  # as the change form takes it; weights as percentages
    display: str  # the value as people read it, e.g. "40%"
    is_default: bool  # no change yet: the starting value applies
    valid_from: datetime | None
    changed_by: PersonName | None
    reason: str | None
    etag: str  # send back as If-Match when changing it
    allowed_actions: list[str]
    # Where the Settings screen lists it: the AI agents' switches are grouped (A-45).
    group: Literal["general", "ai_agents"]
    note: str | None  # e.g. "Not built yet" for an agent's switch before it arrives (A-41)


class SettingChangeRecord(BaseModel):
    value: JsonValue
    display: str
    valid_from: datetime
    changed_by: PersonName
    reason: str | None


RequiredText = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1)]


class SettingChange(BaseModel):
    value: JsonValue = None
    scope_ref: str | None = None
    reason: Annotated[RequiredText, StringConstraints(max_length=2000)]


def _person(ref: str) -> PersonName:
    person = get_people_directory().get(ref)
    return PersonName(person_ref=ref, display_name=person.display_name if person else ref)


def _scope_name(scope_ref: str | None) -> str | None:
    if scope_ref is None:
        return None
    return get_people_directory().entity_name(scope_ref) or scope_ref


def _row(
    session: Session,
    spec: SettingSpec,
    scope_ref: str | None,
    row: Setting | None,
    may_change: bool,
) -> SettingRow:
    api = runtime_settings.api_value(session, spec.key, scope_ref)
    return SettingRow(
        key=spec.key,
        scope_ref=scope_ref,
        scope_name=_scope_name(scope_ref),
        label=spec.label,
        description=spec.description,
        basis=spec.basis,
        input=spec.input,
        unit=spec.unit,
        value=runtime_settings.json_value(spec.key, api),
        display=runtime_settings.display(spec.key, api),
        is_default=row is None,
        valid_from=row.valid_from if row else None,
        changed_by=_person(row.changed_by) if row else None,
        reason=row.reason if row else None,
        etag=runtime_settings.etag(row),
        allowed_actions=["change"] if may_change else [],
        group=spec.group,
        note=spec.note,
    )


def _may_change(policy: AccessMapPolicy, actor: Actor) -> bool:
    return policy.check(actor, Action.EDIT, SETTINGS).allowed


@router.get("", operation_id="listSettings")
def list_settings(
    actor: Annotated[Actor, Depends(current_actor)],
    policy: Annotated[AccessMapPolicy, Depends(get_policy)],
) -> list[SettingRow]:
    """Every setting in force. Per-entity settings have one row per entity."""
    if not policy.check(actor, Action.READ, SETTINGS).allowed:
        raise ProblemError(404, "not_found")
    session = policy.session
    may_change = _may_change(policy, actor)
    rows = [
        _row(session, spec, scope_ref, row, may_change)
        for spec, scope_ref, row in runtime_settings.all_rows(session)
    ]
    # Registry order; a per-entity setting's rows by entity name.
    order = list(runtime_settings.SPECS)
    return sorted(rows, key=lambda r: (order.index(r.key), r.scope_name or ""))


@router.get("/{key}/history", operation_id="listSettingHistory")
def list_setting_history(
    key: str,
    actor: Annotated[Actor, Depends(current_actor)],
    policy: Annotated[AccessMapPolicy, Depends(get_policy)],
    scope_ref: str | None = None,
) -> list[SettingChangeRecord]:
    """Every change to one setting, newest first. Empty while the starting value applies."""
    if not policy.check(actor, Action.READ, SETTINGS).allowed:
        raise ProblemError(404, "not_found")
    spec = runtime_settings.spec_for(key)
    session = policy.session
    return [
        SettingChangeRecord(
            value=runtime_settings.json_value(key, api := spec.to_api(row.value["value"])),
            display=runtime_settings.display(key, api),
            valid_from=row.valid_from,
            changed_by=_person(row.changed_by),
            reason=row.reason,
        )
        for row in runtime_settings.history(session, key, scope_ref)
    ]


@router.put(
    "/{key}",
    operation_id="changeSetting",
    responses={200: {"headers": {"ETag": {"schema": {"type": "string"}}}}},
)
def change_setting(
    key: str,
    body: SettingChange,
    actor: Annotated[Actor, Depends(current_actor)],
    policy: Annotated[AccessMapPolicy, Depends(get_policy)],
    idem: Annotated[Idempotency, Depends(idempotency)],
    if_match: Annotated[str | None, Header()] = None,
) -> SettingRow:
    """Change a setting, with a reason (CPO only: DM-09, R-07). Takes effect at
    once (A-6). Send the row's etag as If-Match; a stale one gets 412."""
    if not _may_change(policy, actor):
        raise ProblemError(403, "forbidden", "Only the CPO changes settings.")
    if not if_match:
        raise ProblemError(
            428, "if_match_required", "Send the setting's etag as If-Match when changing it."
        )
    if (replay := idem.begin({"key": key, **body.model_dump(mode="json")})) is not None:
        return replay  # type: ignore[return-value]
    session = policy.session
    row = runtime_settings.change(
        session,
        key=key,
        value=body.value,
        scope_ref=body.scope_ref,
        reason=body.reason,
        changed_by=actor.person_ref,
        if_match=if_match,
    )
    result = _row(session, runtime_settings.spec_for(key), body.scope_ref, row, True)
    response: JSONResponse = idem.done(200, result, headers={"ETag": result.etag})
    return response  # type: ignore[return-value]
