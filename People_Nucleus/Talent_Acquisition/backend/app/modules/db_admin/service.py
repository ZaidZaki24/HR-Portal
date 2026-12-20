"""
Admin Console → Database: every table in the Nucleus database, its attributes
and its rows, with add / edit / delete.

Three kinds of table:
  nucleus   Nucleus's own records (mv_<name>: pk, sk, item JSON). Fields = the
            JSON keys; records and fields can be added, changed and deleted.
  hr_copy   Copies of HR tables made by the daily HR sync (hrsrc_*: row_key,
            data JSON). Editable the same way. An edit stays until HR changes
            that row (the sync only rewrites rows whose HR fingerprint changed);
            a deleted row comes back on the next sync while HR still has it.
  other     Any other table (other modules). Records can be added, changed and
            deleted by the table's primary key; its columns belong to its module
            and aren't changed here.

Locked: audit trails stay exactly as written (they record every change made
here), and tables holding sign-in secrets don't show or change their rows.
Values of fields that look like credentials (password_hash, tokens...) are
masked everywhere and kept as they are when a record is edited.

Table names are only ever taken from the database's own catalogue, never from
the request, so nothing user-typed reaches the SQL as an identifier.
"""
import json
import re

from app.core import config
from app.db import raw
from app.db.sql import TABLES, _dumps, keys_of, sql_name
from app.modules.hr_sync import mirror

MASK = "••••••"
SECRET_FIELD = re.compile(r"pass(word)?|passwd|pwd|secret|token|otp|salt|_hash$|^hash$", re.IGNORECASE)
# Rows never shown: they hold sign-in codes, sessions and revoked tokens. The
# permission settings are changed only from People & permissions (so every
# change is checked and logged).
HIDDEN = {config.T_AUTH_CODES, config.T_REVOKED_TOKENS, config.T_SESSIONS, config.T_PERMISSIONS}
# Shown but never changed here.
READ_ONLY = {config.T_AUDIT, config.T_LOGIN_AUDIT} | HIDDEN
SAMPLE = 2000
PAGE_MAX = 200

_LOGICAL = {sql_name(n): n for n in TABLES}


class NotAllowed(ValueError):
    """The request can't be done on this table (reason in the message)."""


# ── catalogue ───────────────────────────────────────────────────────────────
def _catalogue() -> list[dict]:
    """[{table, estimate, pk: [columns]}] for every user table in the database."""
    with raw.cursor() as cur:
        if raw.pg():
            cur.execute(
                "SELECT n.nspname, c.relname, c.reltuples::bigint FROM pg_class c "
                "JOIN pg_namespace n ON n.oid = c.relnamespace "
                "WHERE c.relkind IN ('r', 'p') AND n.nspname NOT IN ('pg_catalog', 'information_schema') "
                "AND n.nspname NOT LIKE 'pg_toast%%' ORDER BY n.nspname, c.relname")
            rows = cur.fetchall()
            cur.execute(
                "SELECT n.nspname, c.relname, a.attname FROM pg_index i "
                "JOIN pg_class c ON c.oid = i.indrelid JOIN pg_namespace n ON n.oid = c.relnamespace "
                "JOIN pg_attribute a ON a.attrelid = c.oid AND a.attnum = ANY(i.indkey) "
                "WHERE i.indisprimary ORDER BY n.nspname, c.relname, array_position(i.indkey::int2[], a.attnum)")
            pks: dict[str, list[str]] = {}
            for ns, rel, col in cur.fetchall():
                pks.setdefault(rel if ns == "public" else f"{ns}.{rel}", []).append(col)
            out = []
            for ns, rel, est in rows:
                name = rel if ns == "public" else f"{ns}.{rel}"
                out.append({"table": name, "estimate": int(est) if est is not None and est >= 0 else None,
                            "pk": pks.get(name, [])})
            return out
        cur.execute("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name")
        names = [r[0] for r in cur.fetchall()]
        out = []
        for n in names:
            cur.execute(f"PRAGMA table_info({raw.quote(n)})")
            cols = sorted((r[5], r[1]) for r in cur.fetchall() if r[5])
            out.append({"table": n, "estimate": None, "pk": [c for _, c in cols]})
        return out


def describe(table: str, pk: list[str] | None = None) -> dict:
    """What kind of table this is and what may be done with it."""
    logical = _LOGICAL.get(table)
    if table.startswith(mirror.PREFIX):
        return {"table": table, "name": table, "kind": "hr_copy", "editable": True, "fields_editable": True,
                "rows_hidden": False, "key_fields": ["row_key"],
                "note": "Copied from HR every day. Your edit stays until HR changes that row; "
                        "a deleted row comes back on the next sync while HR still has it."}
    if logical:
        pk_name, sk_name, _ = keys_of(logical)
        hidden = logical in HIDDEN
        locked = logical in READ_ONLY
        note = ("Holds sign-in secrets, so its rows aren't shown or changed." if hidden else
                "An audit trail: kept exactly as written, including every change made on this page." if locked else
                "Kept by the HR data sync." if logical == config.T_HR_SYNC else None)
        return {"table": table, "name": logical, "kind": "nucleus", "editable": not locked,
                "fields_editable": not locked, "rows_hidden": hidden,
                "key_fields": [k for k in (pk_name, sk_name) if k], "note": note}
    pk = pk or []
    internal = table == mirror.SEEN
    editable = bool(pk) and not internal
    note = ("Scratch space the HR sync uses during a run." if internal else
            "Records can be changed by their key; the columns belong to the module that owns this table."
            if editable else "Has no primary key, so its records can't be told apart safely: read-only.")
    return {"table": table, "name": table, "kind": "other", "editable": editable, "fields_editable": False,
            "rows_hidden": False, "key_fields": pk, "note": note}


def tables() -> list[dict]:
    return [{**describe(t["table"], t["pk"]), "rows_estimate": t["estimate"]} for t in _catalogue()]


def _resolve(table: str) -> dict:
    """The table as the database knows it, or NotAllowed."""
    found = next((t for t in _catalogue() if t["table"] == table), None)
    if not found:
        raise NotAllowed("No such table.")
    return describe(table, found["pk"])


def _columns(table: str) -> list[str]:
    with raw.cursor() as cur:
        if raw.pg():
            schema, _, rel = table.rpartition(".")
            cur.execute("SELECT column_name FROM information_schema.columns WHERE table_schema = %s "
                        "AND table_name = %s ORDER BY ordinal_position", (schema or "public", rel))
            return [r[0] for r in cur.fetchall()]
        cur.execute(f"PRAGMA table_info({raw.quote(table)})")
        return [r[1] for r in cur.fetchall()]


# ── reading ─────────────────────────────────────────────────────────────────
def _mask(record: dict) -> dict:
    return {k: (MASK if SECRET_FIELD.search(k) and v not in (None, "") else v) for k, v in record.items()}


def _load(v):
    if isinstance(v, (str, bytes)):
        try:
            return json.loads(v)
        except ValueError:
            return v
    return v


def _type(v) -> str:
    if v is None:
        return "empty"
    if isinstance(v, bool):
        return "yes/no"
    if isinstance(v, (int, float)):
        return "number"
    if isinstance(v, list):
        return "list"
    if isinstance(v, dict):
        return "object"
    if isinstance(v, str) and re.match(r"\d{4}-\d{2}-\d{2}([T ]\d{2}:\d{2})?", v):
        return "date"
    return "text"


def attributes(records: list[dict]) -> list[dict]:
    """Every field seen, its type(s) and how many records fill it in."""
    seen: dict[str, dict] = {}
    for r in records:
        for k, v in r.items():
            a = seen.setdefault(k, {"name": k, "types": set(), "filled": 0})
            if v not in (None, "", [], {}):
                a["filled"] += 1
                a["types"].add(_type(v))
    out = []
    for a in seen.values():
        types = sorted(a["types"]) or ["empty"]
        out.append({"name": a["name"], "type": " / ".join(types), "filled": a["filled"],
                    "secret": bool(SECRET_FIELD.search(a["name"]))})
    return out


def _like() -> str:
    return "ILIKE" if raw.pg() else "LIKE"


def browse(table: str, q: str = "", offset: int = 0, limit: int = 50) -> dict:
    """One page of rows plus the table's attributes."""
    d = _resolve(table)
    limit = max(1, min(int(limit or 50), PAGE_MAX))
    offset = max(0, int(offset or 0))
    t, p = raw.quote(table), raw.ph()
    out = {**d, "rows": [], "attributes": [], "total": 0, "offset": offset, "limit": limit, "columns": None}

    with raw.cursor() as cur:
        if d["kind"] == "other":
            if raw.pg():
                schema, _, rel = table.rpartition(".")
                cur.execute("SELECT column_name, data_type FROM information_schema.columns "
                            "WHERE table_schema = %s AND table_name = %s ORDER BY ordinal_position",
                            (schema or "public", rel))
                out["columns"] = [{"name": c, "type": ty} for c, ty in cur.fetchall()]
                where, args = ("WHERE x::text ILIKE %s", [f"%{q}%"]) if q else ("", [])
                cur.execute(f"SELECT COUNT(*) FROM {t} x {where}", args)
                out["total"] = int(cur.fetchone()[0])
                order = f"ORDER BY {', '.join(raw.quote(c) for c in d['key_fields'])} " if d["key_fields"] else ""
                cur.execute(f"SELECT * FROM {t} x {where} {order}LIMIT {limit} OFFSET {offset}", args)
            else:
                cur.execute(f"SELECT COUNT(*) FROM {t}")
                out["total"] = int(cur.fetchone()[0])
                order = f"ORDER BY {', '.join(raw.quote(c) for c in d['key_fields'])} " if d["key_fields"] else ""
                cur.execute(f"SELECT * FROM {t} {order}LIMIT {limit} OFFSET {offset}")
            names = [c[0] for c in cur.description]
            rows = [{n: mirror.clean(v) for n, v in zip(names, r)} for r in cur.fetchall()]
            pk = d["key_fields"]
            out["rows"] = [{"key": {c: r.get(c) for c in pk} if pk else None, "record": _mask(r)} for r in rows]
            out["attributes"] = attributes(rows) or [{"name": c["name"], "type": c["type"], "filled": 0, "secret": False}
                                                     for c in (out["columns"] or [])]
            return out

        if d["kind"] == "hr_copy":
            col, key_sql, extra = "data", "row_key", ", removed_at"
        else:
            col, key_sql, extra = "item", "pk, sk", ""
        text = f"{col}::text" if raw.pg() else col
        where, args = (f"WHERE {text} {_like()} {p}", [f"%{q}%"]) if q else ("", [])
        cur.execute(f"SELECT COUNT(*) FROM {t} {where}", args)
        out["total"] = int(cur.fetchone()[0])
        cur.execute(f"SELECT {col} FROM {t} LIMIT {SAMPLE}")
        sample = [_load(r[0]) for r in cur.fetchall()]
        out["attributes"] = attributes([s for s in sample if isinstance(s, dict)])
        if d["rows_hidden"]:
            return out
        cur.execute(f"SELECT {key_sql}, {col}{extra} FROM {t} {where} ORDER BY {key_sql} "
                    f"LIMIT {limit} OFFSET {offset}", args)
        for r in cur.fetchall():
            if d["kind"] == "hr_copy":
                key, record, meta = {"row_key": r[0]}, _load(r[1]), {"removed": r[2] is not None}
            else:
                key, record, meta = {"pk": r[0], "sk": r[1]}, _load(r[2]), {}
            out["rows"].append({"key": key, "record": _mask(record if isinstance(record, dict) else {"value": record}),
                                **meta})
    return out


# ── writing ─────────────────────────────────────────────────────────────────
def _editable(table: str) -> dict:
    d = _resolve(table)
    if not d["editable"]:
        raise NotAllowed(d.get("note") or "This table can't be changed here.")
    return d


def _clean_item(item) -> dict:
    if not isinstance(item, dict) or not item:
        raise NotAllowed("The record must be a JSON object with at least one field.")
    return dict(item)


def _no_masks(item: dict):
    if any(v == MASK for v in item.values()):
        raise NotAllowed("Replace the hidden values before adding.")


def _json(v) -> str:
    return _dumps(v)


# Nucleus records: pk / sk come from the record's own key fields.
def _key_of(d: dict, item: dict) -> tuple[str, str]:
    pk_name, sk_name, _ = keys_of(d["name"])
    if item.get(pk_name) in (None, ""):
        raise NotAllowed(f'"{pk_name}" is required.')
    if sk_name and item.get(sk_name) in (None, ""):
        raise NotAllowed(f'"{sk_name}" is required.')
    return str(item[pk_name]), str(item[sk_name]) if sk_name else ""


def _get_item(table: str, pk: str, sk: str):
    p = raw.ph()
    with raw.cursor() as cur:
        cur.execute(f"SELECT item FROM {raw.quote(table)} WHERE pk = {p} AND sk = {p}", (pk, sk))
        r = cur.fetchone()
    return _load(r[0]) if r else None


def _write(table: str, pk: str, sk: str, item: dict):
    p = raw.ph()
    cast = "::jsonb" if raw.pg() else ""
    with raw.cursor() as cur:
        cur.execute(f"INSERT INTO {raw.quote(table)} (pk, sk, item) VALUES ({p}, {p}, {p}{cast}) "
                    "ON CONFLICT (pk, sk) DO UPDATE SET item = excluded.item", (pk, sk, _json(item)))


# HR copies: row_key + data.
def _hr_get(table: str, row_key: str):
    p = raw.ph()
    with raw.cursor() as cur:
        cur.execute(f"SELECT data FROM {raw.quote(table)} WHERE row_key = {p}", (row_key,))
        r = cur.fetchone()
    return _load(r[0]) if r else None


def _restore_masks(item: dict, before: dict):
    for k, v in list(item.items()):          # masked values: keep what was stored
        if v == MASK and k in before:
            item[k] = before[k]


def add(table: str, item) -> dict:
    d = _editable(table)
    item = _clean_item(item)
    _no_masks(item)
    if d["kind"] == "nucleus":
        pk, sk = _key_of(d, item)
        if _get_item(table, pk, sk) is not None:
            raise NotAllowed("A record with this key already exists. Edit that one instead.")
        _write(table, pk, sk, item)
        return {"key": {"pk": pk, "sk": sk}, "record": _mask(item)}
    if d["kind"] == "hr_copy":
        row_key = str(item.pop("row_key", "") or "").strip()
        if not row_key:
            raise NotAllowed('"row_key" is required.')
        if _hr_get(table, row_key) is not None:
            raise NotAllowed("A row with this row_key already exists. Edit that one instead.")
        p, cast = raw.ph(), "::jsonb" if raw.pg() else ""
        now = mirror_now()
        with raw.cursor() as cur:
            cur.execute(f"INSERT INTO {raw.quote(table)} (row_key, data, row_hash, first_seen, last_seen, removed_at) "
                        f"VALUES ({p}, {p}{cast}, {p}, {p}, {p}, NULL)",
                        (row_key, _json(item), mirror.fingerprint(item), now, now))
        return {"key": {"row_key": row_key}, "record": _mask(item)}
    # other: a plain table, by its primary key
    cols = _columns(table)
    unknown = [k for k in item if k not in cols]
    if unknown:
        raise NotAllowed(f"Not columns of this table: {', '.join(unknown)}.")
    missing = [k for k in d["key_fields"] if item.get(k) in (None, "")]
    if missing:
        raise NotAllowed(f"Required: {', '.join(missing)}.")
    p = raw.ph()
    names = list(item)
    try:
        with raw.cursor() as cur:
            cur.execute(f"INSERT INTO {raw.quote(table)} ({', '.join(raw.quote(c) for c in names)}) "
                        f"VALUES ({', '.join([p] * len(names))})", [_plain(item[c]) for c in names])
    except Exception as exc:  # noqa: BLE001 - duplicate key, wrong type...: say why
        raise NotAllowed(f"The database refused it: {_db_reason(exc)}") from None
    return {"key": {c: item[c] for c in d["key_fields"]}, "record": _mask(item)}


def edit(table: str, key: dict, item) -> dict:
    d = _editable(table)
    item = _clean_item(item)
    key = key or {}
    if d["kind"] == "nucleus":
        pk, sk = str(key.get("pk") or ""), str(key.get("sk") or "")
        before = _get_item(table, pk, sk)
        if before is None:
            raise NotAllowed("That record no longer exists.")
        _restore_masks(item, before)
        if _key_of(d, item) != (pk, sk):
            raise NotAllowed(f'The key fields ({", ".join(d["key_fields"])}) can\'t be changed. Add a new record instead.')
        _write(table, pk, sk, item)
        return {"key": {"pk": pk, "sk": sk}, "record": _mask(item)}
    if d["kind"] == "hr_copy":
        row_key = str(key.get("row_key") or "")
        before = _hr_get(table, row_key)
        if before is None:
            raise NotAllowed("That row no longer exists.")
        item.pop("row_key", None)
        _restore_masks(item, before)
        p, cast = raw.ph(), "::jsonb" if raw.pg() else ""
        # row_hash is left as HR's fingerprint, so the sync keeps this edit
        # until HR itself changes the row.
        with raw.cursor() as cur:
            cur.execute(f"UPDATE {raw.quote(table)} SET data = {p}{cast} WHERE row_key = {p}", (_json(item), row_key))
        return {"key": {"row_key": row_key}, "record": _mask(item)}
    pk = d["key_fields"]
    if any(c not in key for c in pk):
        raise NotAllowed("The record's key is missing.")
    cols = _columns(table)
    sets = {k: v for k, v in item.items() if k in cols and k not in pk and v != MASK}
    if any(k in pk and str(v) != str(key[k]) for k, v in item.items()):
        raise NotAllowed(f"The key columns ({', '.join(pk)}) can't be changed. Add a new record instead.")
    if not sets:
        raise NotAllowed("Nothing to change.")
    p = raw.ph()
    try:
        with raw.cursor() as cur:
            cur.execute(f"UPDATE {raw.quote(table)} SET {', '.join(f'{raw.quote(c)} = {p}' for c in sets)} "
                        f"WHERE {' AND '.join(f'{raw.quote(c)} = {p}' for c in pk)}",
                        [_plain(v) for v in sets.values()] + [key[c] for c in pk])
            if not cur.rowcount:
                raise NotAllowed("That record no longer exists.")
    except NotAllowed:
        raise
    except Exception as exc:  # noqa: BLE001
        raise NotAllowed(f"The database refused it: {_db_reason(exc)}") from None
    return {"key": {c: key[c] for c in pk}, "record": _mask({**item, **sets})}


def remove(table: str, key: dict) -> dict:
    d = _editable(table)
    key = key or {}
    p = raw.ph()
    if d["kind"] == "nucleus":
        where, args = f"pk = {p} AND sk = {p}", (str(key.get("pk") or ""), str(key.get("sk") or ""))
    elif d["kind"] == "hr_copy":
        where, args = f"row_key = {p}", (str(key.get("row_key") or ""),)
    else:
        if any(c not in key for c in d["key_fields"]):
            raise NotAllowed("The record's key is missing.")
        where = " AND ".join(f"{raw.quote(c)} = {p}" for c in d["key_fields"])
        args = tuple(key[c] for c in d["key_fields"])
    try:
        with raw.cursor() as cur:
            cur.execute(f"DELETE FROM {raw.quote(table)} WHERE {where}", args)
            gone = cur.rowcount or 0
    except Exception as exc:  # noqa: BLE001 - e.g. other rows still point at it
        raise NotAllowed(f"The database refused it: {_db_reason(exc)}") from None
    if not gone:
        raise NotAllowed("That record no longer exists.")
    return {"deleted": True}


def _plain(v):
    """A value for a plain column: lists / objects as JSON text."""
    return json.dumps(v, ensure_ascii=False) if isinstance(v, (dict, list)) else v


def _db_reason(exc: Exception) -> str:
    return (str(exc).splitlines() or [type(exc).__name__])[0][:200]


def mirror_now() -> str:
    from datetime import datetime, timezone
    return datetime.now(timezone.utc).isoformat()


# ── fields (attributes) across every record ─────────────────────────────────
# Nucleus records keep their fields in `item`, HR copies in `data`. The columns
# of other modules' tables aren't changed here.
FIELD_NAME = re.compile(r"^[A-Za-z_][A-Za-z0-9_ .-]{0,63}$")


def _field_table(table: str) -> tuple[dict, str]:
    d = _editable(table)
    if not d.get("fields_editable"):
        raise NotAllowed("This table's columns belong to the module that owns it, so they aren't changed here.")
    return d, ("data" if d["kind"] == "hr_copy" else "item")


def _field_guard(d: dict, name: str, what: str):
    if not FIELD_NAME.match(name or "") or name != name.strip():
        raise NotAllowed("Field names start with a letter or _, then letters, digits, spaces, _ . or - (max 64).")
    if d["kind"] == "nucleus" and name in d["key_fields"]:
        raise NotAllowed(f'"{name}" is a key field: it identifies each record, so it can\'t be {what}.')
    if SECRET_FIELD.search(name):
        raise NotAllowed(f'"{name}" holds credentials and can\'t be {what} here.')


def _path(name: str) -> str:
    return '$."' + name.replace('"', '') + '"'


def _count_with(table: str, col: str, name: str) -> int:
    with raw.cursor() as cur:
        if raw.pg():
            cur.execute(f"SELECT COUNT(*) FROM {raw.quote(table)} WHERE {col} ? %s", (name,))
        else:
            cur.execute(f"SELECT COUNT(*) FROM {raw.quote(table)} WHERE json_type({col}, ?) IS NOT NULL", (_path(name),))
        return int(cur.fetchone()[0])


def field_add(table: str, name: str, default=None) -> dict:
    """Add a field to every record that doesn't have it, set to `default`."""
    d, col = _field_table(table)
    name = str(name or "")
    _field_guard(d, name, "added")
    value = json.dumps(default, ensure_ascii=False)
    t = raw.quote(table)
    with raw.cursor() as cur:
        if raw.pg():
            cur.execute(f"UPDATE {t} SET {col} = {col} || jsonb_build_object(%s::text, %s::jsonb) "
                        f"WHERE NOT ({col} ? %s)", (name, value, name))
        else:
            cur.execute(f"UPDATE {t} SET {col} = json_set({col}, ?, json(?)) WHERE json_type({col}, ?) IS NULL",
                        (_path(name), value, _path(name)))
        changed = max(cur.rowcount or 0, 0)
    return {"field": name, "records_changed": changed}


def field_rename(table: str, old: str, new: str) -> dict:
    """Rename a field in every record that has it."""
    d, col = _field_table(table)
    old, new = str(old or ""), str(new or "")
    _field_guard(d, old, "renamed")
    _field_guard(d, new, "used")
    if old == new:
        raise NotAllowed("The new name is the same as the old one.")
    if _count_with(table, col, new):
        raise NotAllowed(f'Some records already have a field called "{new}". Pick another name.')
    t = raw.quote(table)
    with raw.cursor() as cur:
        if raw.pg():
            cur.execute(f"UPDATE {t} SET {col} = ({col} - %s::text) || jsonb_build_object(%s::text, {col} -> %s::text) "
                        f"WHERE {col} ? %s", (old, new, old, old))
        else:
            po, pn = _path(old), _path(new)
            cur.execute(
                f"UPDATE {t} SET {col} = json_set(json_remove({col}, ?), ?, CASE "
                f"WHEN json_type({col}, ?) IN ('object', 'array') THEN json(json_extract({col}, ?)) "
                f"WHEN json_type({col}, ?) = 'true' THEN json('true') "
                f"WHEN json_type({col}, ?) = 'false' THEN json('false') "
                f"ELSE json_extract({col}, ?) END) WHERE json_type({col}, ?) IS NOT NULL",
                (po, pn, po, po, po, po, po, po))
        changed = max(cur.rowcount or 0, 0)
    return {"field": new, "records_changed": changed}


def field_delete(table: str, name: str, confirm: str) -> dict:
    """Remove a field from every record. Needs the field name typed again."""
    d, col = _field_table(table)
    name = str(name or "")
    _field_guard(d, name, "deleted")
    if (confirm or "").strip() != name.strip():
        raise NotAllowed(f'Type the field name "{name}" to confirm.')
    t = raw.quote(table)
    with raw.cursor() as cur:
        if raw.pg():
            cur.execute(f"UPDATE {t} SET {col} = {col} - %s::text WHERE {col} ? %s", (name, name))
        else:
            cur.execute(f"UPDATE {t} SET {col} = json_remove({col}, ?) WHERE json_type({col}, ?) IS NOT NULL",
                        (_path(name), _path(name)))
        changed = max(cur.rowcount or 0, 0)
    return {"field": name, "records_changed": changed}
