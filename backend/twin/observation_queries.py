"""Bounded keyset reads with cursors tied to normalized filters."""

import base64
import json
import math
from datetime import UTC, datetime

from twin.experiment_store import Conflict

OFFSET = (
    "(COALESCE(json_extract(body,'$.sent_ns')-json_extract(body,'$.scheduled_ns'),0)"
    "+json_extract(body,'$.scheduled_offset_ns'))/1000000000.0"
)


def query_page(
    store,
    table,
    *,
    limit=50,
    cursor=None,
    run_id=None,
    state=None,
    profile=None,
    action=None,
    actor=None,
    since=None,
    until=None,
    from_s=0,
    to_s=None,
):
    if table not in {"experiments", "events", "activity"} or not 1 <= limit <= 200:
        raise Conflict("invalid_request", "Consulta inválida", 422)
    unsupported = (
        (table == "experiments" and any(v is not None for v in (run_id, action)))
        or (
            table == "events" and any(v is not None for v in (profile, action, actor, since, until))
        )
        or (table == "activity" and any(v is not None for v in (state, profile)))
    )
    if unsupported:
        raise Conflict("invalid_filter", "Filtro incompatible con el recurso", 422)
    if (
        not math.isfinite(from_s)
        or from_s < 0
        or (to_s is not None and (not math.isfinite(to_s) or to_s <= from_s))
    ):
        raise Conflict("invalid_interval", "El final debe ser posterior al inicio", 422)
    dates = []
    for value in (since, until):
        if value:
            try:
                date = datetime.fromisoformat(value)
                if date.tzinfo is None:
                    raise ValueError()
                value = date.astimezone(UTC).isoformat()
            except ValueError:
                raise Conflict(
                    "invalid_interval", "Fecha con zona horaria requerida", 422
                ) from None
        dates.append(value)
    since, until = dates
    if since and until and since >= until:
        raise Conflict("invalid_interval", "Intervalo de fechas inválido", 422)
    filters = [table, run_id, state, profile, action, actor, since, until, from_s, to_s]
    after = 2**63 - 1
    if cursor:
        try:
            decoded = json.loads(base64.urlsafe_b64decode(cursor))
            if decoded[0] != filters or type(decoded[1]) is not int or not 0 < decoded[1] < 2**63:
                raise ValueError()
            after = decoded[1]
        except (ValueError, TypeError, IndexError, KeyError):
            raise Conflict("invalid_cursor", "Cursor incompatible con los filtros", 422) from None
    clauses, args = ["seq<?"], [after]
    for expression, value in [
        ("experiment_id=?", run_id),
        (("json_extract(body,'$.state')=?" if table == "events" else "state=?"), state),
        ("json_extract(input,'$.profile')=?", profile),
        ("action=?", action),
        ("actor=?", actor),
        ("created_at>=?", since),
        ("created_at<?", until),
    ]:
        if value is not None:
            clauses.append(expression)
            args.append(value)
    if table == "events" and (from_s or to_s is not None):
        clauses.append(OFFSET + ">=?")
        args.append(from_s)
        if to_s is not None:
            clauses.append(OFFSET + "<?")
            args.append(to_s)
    with store.connect() as db:
        rows = [
            dict(r)
            for r in db.execute(
                f"SELECT * FROM {table} WHERE "
                + " AND ".join(clauses)
                + " ORDER BY seq DESC LIMIT ?",
                (*args, limit + 1),
            )
        ]
    next_cursor = (
        base64.urlsafe_b64encode(json.dumps([filters, rows[limit - 1]["seq"]]).encode()).decode()
        if len(rows) > limit
        else None
    )
    rows = rows[:limit]
    if table == "experiments":
        rows = [store.get(r["id"]) for r in rows]
    if table == "events":
        rows = [json.loads(r["body"]) for r in rows]
    return {"items": rows, "next_cursor": next_cursor}


def request_detail(store, id, source_row):
    store.get(id)
    with store.connect() as db:
        row = db.execute(
            "SELECT body FROM events WHERE experiment_id=? AND source_row=?", (id, source_row)
        ).fetchone()
    if not row:
        raise Conflict("not_found", "Petición no disponible", 404)
    return json.loads(row[0])
