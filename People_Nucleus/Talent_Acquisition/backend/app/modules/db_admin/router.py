"""Admin Console → Database. Admin only; every change goes to the security audit."""
from fastapi import APIRouter, Depends, HTTPException, Request

from app.core import auth
from app.core.deps import audit as security_audit
from app.modules.db_admin import service

router = APIRouter()


def _run(fn, *args):
    try:
        return fn(*args)
    except service.NotAllowed as exc:
        raise HTTPException(status_code=400, detail=str(exc))


@router.get("/admin/db/tables")
def db_tables(me: dict = Depends(auth.current_super_admin)):
    """Every table in the Nucleus database, with its kind and what may be done."""
    return {"tables": service.tables()}


@router.get("/admin/db/table")
def db_table(table: str, q: str = "", offset: int = 0, limit: int = 50,
             me: dict = Depends(auth.current_super_admin)):
    """One page of a table's rows plus all of its attributes."""
    return _run(service.browse, table, q, offset, limit)


@router.post("/admin/db/rows")
def db_add(body: dict, request: Request, me: dict = Depends(auth.current_super_admin)):
    out = _run(service.add, str(body.get("table") or ""), body.get("record"))
    security_audit("db_row_added", request, role=me.get("role"), who=me.get("email"), table=body.get("table"))
    return out


@router.put("/admin/db/rows")
def db_edit(body: dict, request: Request, me: dict = Depends(auth.current_super_admin)):
    out = _run(service.edit, str(body.get("table") or ""), body.get("key"), body.get("record"))
    security_audit("db_row_edited", request, role=me.get("role"), who=me.get("email"), table=body.get("table"))
    return out


@router.post("/admin/db/rows/delete")
def db_delete(body: dict, request: Request, me: dict = Depends(auth.current_super_admin)):
    out = _run(service.remove, str(body.get("table") or ""), body.get("key"))
    security_audit("db_row_deleted", request, role=me.get("role"), who=me.get("email"), table=body.get("table"))
    return out


@router.post("/admin/db/fields")
def db_field(body: dict, request: Request, me: dict = Depends(auth.current_super_admin)):
    """Add, rename or delete a field across every record of a Nucleus table.
    body: {table, action: add|rename|delete, name, new_name?, default?, confirm?}"""
    table, action = str(body.get("table") or ""), body.get("action")
    if action == "add":
        out = _run(service.field_add, table, body.get("name"), body.get("default"))
    elif action == "rename":
        out = _run(service.field_rename, table, body.get("name"), body.get("new_name"))
    elif action == "delete":
        out = _run(service.field_delete, table, body.get("name"), body.get("confirm"))
    else:
        raise HTTPException(status_code=400, detail="action must be add, rename or delete")
    security_audit(f"db_field_{action}", request, role=me.get("role"), who=me.get("email"), table=table,
                   field=body.get("name"), new_name=body.get("new_name"))
    return out
