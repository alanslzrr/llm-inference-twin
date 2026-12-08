"""SQLite ledger: atomic admission, idempotency, immutable events and bounded reads."""

import base64
import json
import sqlite3
from contextlib import contextmanager
from datetime import UTC, datetime
from uuid import uuid4

TERMINAL = {"completed", "cancelled", "failed", "interrupted"}


def now():
    return datetime.now(UTC).isoformat()


class Conflict(Exception):
    def __init__(self, code, message, status=409):
        self.code, self.message, self.status = code, message, status
        super().__init__(message)


class Store:
    def __init__(self, path):
        self.path = path
        path.parent.mkdir(parents=True, exist_ok=True)
        with self.connect() as db:
            db.executescript("""
                PRAGMA journal_mode=WAL;
                CREATE TABLE IF NOT EXISTS previews (
                    id TEXT PRIMARY KEY, actor TEXT NOT NULL, manifest TEXT NOT NULL,
                    digest TEXT NOT NULL, created_at TEXT NOT NULL);
                CREATE TABLE IF NOT EXISTS experiments (
                    seq INTEGER PRIMARY KEY AUTOINCREMENT, id TEXT UNIQUE NOT NULL,
                    actor TEXT NOT NULL, input TEXT NOT NULL, manifest TEXT NOT NULL,
                    state TEXT NOT NULL, phase TEXT NOT NULL, stop_requested INTEGER DEFAULT 0,
                    created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
                    result TEXT, reason TEXT);
                CREATE UNIQUE INDEX IF NOT EXISTS one_active ON experiments((1))
                    WHERE state NOT IN ('completed','cancelled','failed','interrupted');
                CREATE TABLE IF NOT EXISTS operations (
                    id TEXT PRIMARY KEY, actor TEXT NOT NULL, kind TEXT NOT NULL,
                    key TEXT NOT NULL, input TEXT NOT NULL, experiment_id TEXT NOT NULL,
                    created_at TEXT NOT NULL, UNIQUE(actor,kind,key));
                CREATE TABLE IF NOT EXISTS events (
                    seq INTEGER PRIMARY KEY AUTOINCREMENT, experiment_id TEXT NOT NULL,
                    source_row INTEGER NOT NULL, body TEXT NOT NULL,
                    UNIQUE(experiment_id,source_row));
                CREATE TABLE IF NOT EXISTS activity (
                    seq INTEGER PRIMARY KEY AUTOINCREMENT, actor TEXT NOT NULL,
                    experiment_id TEXT, action TEXT NOT NULL, detail TEXT NOT NULL,
                    created_at TEXT NOT NULL);
                CREATE TABLE IF NOT EXISTS changes (
                    seq INTEGER PRIMARY KEY AUTOINCREMENT, id TEXT UNIQUE NOT NULL,
                    actor TEXT NOT NULL, experiment_id TEXT NOT NULL, scenario_id TEXT,
                    previous TEXT NOT NULL, profile TEXT NOT NULL, state TEXT NOT NULL,
                    phases TEXT NOT NULL, reason TEXT, result TEXT,
                    created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
                CREATE UNIQUE INDEX IF NOT EXISTS one_change ON changes((1))
                    WHERE state NOT IN ('completed','cancelled','failed','interrupted');
                PRAGMA user_version=2;
            """)
            # Reviewed loads are named since CP-10; older previews were the smoke load.
            if "load" not in {c["name"] for c in db.execute("PRAGMA table_info(previews)")}:
                db.execute("ALTER TABLE previews ADD COLUMN load TEXT")
            # Changes may cite the live forecast that motivated them since CP-11.
            if "forecast_index" not in {
                c["name"] for c in db.execute("PRAGMA table_info(changes)")
            }:
                db.execute("ALTER TABLE changes ADD COLUMN forecast_index INTEGER")

    @contextmanager
    def connect(self):
        db = sqlite3.connect(self.path, timeout=10)
        db.row_factory = sqlite3.Row
        db.execute("PRAGMA synchronous=FULL")
        try:
            yield db
            db.commit()
        except BaseException:
            db.rollback()
            raise
        finally:
            db.close()

    def log(self, db, actor, run_id, action, detail):
        db.execute(
            "INSERT INTO activity(actor,experiment_id,action,detail,created_at) VALUES(?,?,?,?,?)",
            (actor, run_id, action, detail, now()),
        )

    def reject(self, actor, code, run_id=None):
        with self.connect() as db:
            self.log(db, actor, run_id, "rejected", code)

    def preview(self, actor, manifest, digest, load=None):
        id = str(uuid4())
        with self.connect() as db:
            db.execute(
                "INSERT INTO previews(id,actor,manifest,digest,created_at,load) "
                "VALUES(?,?,?,?,?,?)",
                (id, actor, json.dumps(manifest), digest, now(), load),
            )
            self.log(db, actor, None, "load_prepared", id)
        return {"id": id, "manifest": manifest, "manifest_sha256": digest}

    def accept(self, actor, key, payload, validate):
        canonical = json.dumps(payload, sort_keys=True)
        with self.connect() as db:
            db.execute("BEGIN IMMEDIATE")
            old = self._repeated(db, actor, "experiment", key, canonical)
            if old:
                return old
            if db.execute(
                "SELECT 1 FROM experiments WHERE state NOT IN "
                "('completed','cancelled','failed','interrupted')"
            ).fetchone():
                raise Conflict(
                    "service_busy", "Hay un experimento activo o pendiente de reconciliación"
                )
            preview = db.execute(
                "SELECT * FROM previews WHERE id=? AND actor=?", (payload["preview_id"], actor)
            ).fetchone()
            if not preview:
                raise Conflict(
                    "preview_not_found", "Prepara la carga con tu sesión antes de iniciar", 404
                )
            manifest = json.loads(preview["manifest"])
            validate(manifest, preview["digest"], preview["load"])
            id, stamp = str(uuid4()), now()
            db.execute(
                "INSERT INTO "
                "experiments(id,actor,input,manifest,state,phase,created_at,updated_at) "
                "VALUES(?,?,?,?,?,?,?,?)",
                (id, actor, canonical, preview["manifest"], "accepted", "accepted", stamp, stamp),
            )
            db.execute(
                "INSERT INTO operations VALUES(?,?,?,?,?,?,?)",
                (id, actor, "experiment", key, canonical, id, stamp),
            )
            self.log(db, actor, id, "accepted", "experiment")
            return id

    def _repeated(self, db, actor, kind, key, canonical):
        old = db.execute(
            "SELECT id,input FROM operations WHERE actor=? AND kind=? AND key=?", (actor, kind, key)
        ).fetchone()
        if old and old["input"] != canonical:
            raise Conflict("idempotency_conflict", "La clave ya está asociada a otros parámetros")
        return old["id"] if old else None

    def stop(self, actor, key, run_id):
        canonical = json.dumps({"experiment_id": run_id}, sort_keys=True)
        with self.connect() as db:
            db.execute("BEGIN IMMEDIATE")
            old = self._repeated(db, actor, "experiment_stop", key, canonical)
            if old:
                return old
            row = db.execute("SELECT state FROM experiments WHERE id=?", (run_id,)).fetchone()
            if not row:
                raise Conflict("not_found", "Experimento inexistente", 404)
            id, stamp = str(uuid4()), now()
            db.execute(
                "INSERT INTO operations VALUES(?,?,?,?,?,?,?)",
                (id, actor, "experiment_stop", key, canonical, run_id, stamp),
            )
            if row["state"] not in TERMINAL:
                db.execute(
                    "UPDATE experiments SET stop_requested=1,state=CASE WHEN "
                    "state='awaiting_reconciliation' THEN state ELSE 'stopping' "
                    "END,updated_at=? WHERE id=?",
                    (stamp, run_id),
                )
            self.log(db, actor, run_id, "stop_requested", id)
            return id

    def _diagnostics(self, id, state, result):
        if state not in {"failed", "interrupted", "awaiting_reconciliation"}:
            return None
        info: dict = {}
        invalid = (result or {}).get("invalid_reasons")
        if invalid:
            info["invalid_reasons"] = invalid
        run_path = self.path.parent / "runs" / id / "run.json"
        if run_path.exists():
            try:
                record = json.loads(run_path.read_text())
            except (OSError, ValueError):
                record = {}
            if record.get("resource_guard"):
                info["resource_guard"] = record["resource_guard"]
            before = (record.get("memory_before") or {}).get("swap_used_mib")
            after = (record.get("memory_after_stop") or {}).get("swap_used_mib")
            limit = (record.get("protocol") or {}).get("max_swap_growth_mib")
            if isinstance(before, int | float) and isinstance(after, int | float):
                info["swap_before_mib"] = round(float(before), 1)
                info["swap_after_mib"] = round(float(after), 1)
                info["swap_delta_mib"] = round(float(after) - float(before), 1)
            if isinstance(limit, int | float):
                info["swap_limit_mib"] = round(float(limit), 1)
            if record.get("failure"):
                info["failure"] = str(record["failure"])
        return info or None

    def get(self, id):
        with self.connect() as db:
            row = db.execute("SELECT * FROM experiments WHERE id=?", (id,)).fetchone()
            if not row:
                raise Conflict("not_found", "Experimento inexistente", 404)
            value = dict(row)
            for key in ("input", "manifest", "result"):
                value[key] = json.loads(value[key]) if value[key] else None
            value["resolved"] = db.execute(
                "SELECT COUNT(*) FROM events WHERE experiment_id=?", (id,)
            ).fetchone()[0]
            value["diagnostics"] = self._diagnostics(id, value["state"], value["result"])
            return value

    def load_of(self, preview_id):
        with self.connect() as db:
            row = db.execute("SELECT load FROM previews WHERE id=?", (preview_id,)).fetchone()
        return row["load"] if row else None

    def operation(self, id):
        with self.connect() as db:
            row = db.execute("SELECT * FROM operations WHERE id=?", (id,)).fetchone()
        if not row:
            raise Conflict("not_found", "Operación inexistente", 404)
        if row["kind"] == "profile_change":
            change = self.change(id)
            return dict(
                schema_version="1",
                id=id,
                kind=row["kind"],
                actor_id=row["actor"],
                idempotency_key=row["key"],
                state=change["state"],
                created_at=row["created_at"],
                updated_at=change["updated_at"],
                experiment_id=change["experiment_id"],
                scenario_id=change["scenario_id"],
                error=None,
            )
        run = self.get(row["experiment_id"])
        state = run["state"]
        if row["kind"] == "experiment_stop" and state in TERMINAL:
            state = "completed"
        return dict(
            schema_version="1",
            id=id,
            kind=row["kind"],
            actor_id=row["actor"],
            idempotency_key=row["key"],
            state=state,
            created_at=row["created_at"],
            updated_at=run["updated_at"],
            experiment_id=run["id"],
            scenario_id=None,
            error=None,
        )

    def phase(self, id, phase):
        with self.connect() as db:
            db.execute("BEGIN IMMEDIATE")
            row = db.execute(
                "SELECT state,actor,phase,stop_requested FROM experiments WHERE id=?", (id,)
            ).fetchone()
            if row["state"] in TERMINAL or row["phase"] == phase:
                return
            state = (
                "draining"
                if phase == "draining"
                else ("stopping" if row["stop_requested"] else "running")
            )
            db.execute(
                "UPDATE experiments SET state=?,phase=?,updated_at=? WHERE id=?",
                (state, phase, now(), id),
            )
            self.log(db, row["actor"], id, "phase", phase)

    def finish(self, id, state, reason, result=None):
        assert state in TERMINAL | {"awaiting_reconciliation"}
        with self.connect() as db:
            db.execute("BEGIN IMMEDIATE")
            row = db.execute("SELECT state,actor FROM experiments WHERE id=?", (id,)).fetchone()
            if row["state"] in TERMINAL:
                return
            if row["state"] == state:
                return
            db.execute(
                "UPDATE experiments SET state=?,phase=?,reason=?,result=COALESCE(?,result),"
                "updated_at=? WHERE id=?",
                (state, state, reason, json.dumps(result) if result else None, now(), id),
            )
            self.log(db, row["actor"], id, state, reason)

    def event(self, id, event):
        body = json.dumps(event, sort_keys=True)
        with self.connect() as db:
            previous = db.execute(
                "SELECT body FROM events WHERE experiment_id=? AND source_row=?",
                (id, event["source_row"]),
            ).fetchone()
            if previous and previous["body"] != body:
                raise RuntimeError("Immutable request event changed")
            db.execute(
                "INSERT OR IGNORE INTO events(experiment_id,source_row,body) VALUES(?,?,?)",
                (id, event["source_row"], body),
            )

    def forecast(self, id, entry):
        """Recorded as the twin's own entry, distinct from operator actions."""
        advice = entry["recommendation"]
        detail = f"Ventana {entry['index'] + 1} · {advice['decision']}" + (
            f" → {advice['profile']}" if advice["decision"] == "change" else ""
        )
        with self.connect() as db:
            self.log(db, "twin", id, "twin_forecast", detail)

    def request_change(self, actor, key, payload, validate):
        """One pending change at a time; the durable key is checked before occupancy."""
        canonical = json.dumps(payload, sort_keys=True)
        with self.connect() as db:
            db.execute("BEGIN IMMEDIATE")
            old = self._repeated(db, actor, "profile_change", key, canonical)
            if old:
                return old
            if db.execute(
                "SELECT 1 FROM changes WHERE state NOT IN "
                "('completed','cancelled','failed','interrupted')"
            ).fetchone():
                raise Conflict("change_pending", "Ya hay un cambio de perfil en curso")
            previous = validate()
            id, stamp = str(uuid4()), now()
            phases = json.dumps([{"phase": "accepted", "at": stamp}])
            db.execute(
                "INSERT INTO changes(id,actor,experiment_id,scenario_id,forecast_index,previous,"
                "profile,state,phases,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?)",
                (
                    id,
                    actor,
                    payload["experiment_id"],
                    payload["scenario_id"],
                    payload.get("forecast_index"),
                    previous,
                    payload["profile"],
                    "accepted",
                    phases,
                    stamp,
                    stamp,
                ),
            )
            db.execute(
                "INSERT INTO operations VALUES(?,?,?,?,?,?,?)",
                (id, actor, "profile_change", key, canonical, payload["experiment_id"], stamp),
            )
            self.log(
                db,
                actor,
                payload["experiment_id"],
                "profile_change_requested",
                f"{previous} → {payload['profile']}",
            )
            return id

    def change(self, id):
        with self.connect() as db:
            row = db.execute(
                "SELECT seq,id,actor,experiment_id,scenario_id,forecast_index,previous,profile,"
                "state,phases,reason,result,created_at,updated_at FROM changes WHERE id=?",
                (id,),
            ).fetchone()
        if not row:
            raise Conflict("change_not_found", "El cambio de perfil no existe", 404)
        value = dict(row)
        value["phases"] = json.loads(value["phases"])
        value["result"] = json.loads(value["result"]) if value["result"] else None
        return value

    def changes(self, limit=20, experiment_id=None):
        query, args = "SELECT id FROM changes", []
        if experiment_id:
            query, args = query + " WHERE experiment_id=?", [experiment_id]
        with self.connect() as db:
            ids = [
                r["id"] for r in db.execute(query + " ORDER BY seq DESC LIMIT ?", (*args, limit))
            ]
        return [self.change(id) for id in ids]

    def measured_pauses(self):
        """Seconds without admissions of every applied change in a run whose replay stayed valid."""
        with self.connect() as db:
            rows = db.execute(
                "SELECT json_extract(c.result, '$.evaluation.transition.paused_seconds') AS paused "
                "FROM changes c JOIN experiments e ON e.id = c.experiment_id "
                "WHERE c.state = 'completed' AND json_extract(e.result, '$.valid_replay') = 1"
            ).fetchall()
        return [float(r["paused"]) for r in rows if r["paused"] is not None]

    def pending_change(self, experiment_id):
        with self.connect() as db:
            row = db.execute(
                "SELECT id FROM changes WHERE experiment_id=? AND state NOT IN "
                "('completed','cancelled','failed','interrupted')",
                (experiment_id,),
            ).fetchone()
        return self.change(row["id"]) if row else None

    def advance_change(self, id, state, reason=None, result=None):
        """Append a phase; terminal states keep their first outcome."""
        with self.connect() as db:
            db.execute("BEGIN IMMEDIATE")
            row = db.execute(
                "SELECT state,actor,experiment_id,phases,result FROM changes WHERE id=?", (id,)
            ).fetchone()
            if row["state"] in TERMINAL:
                if result is not None:  # the linked evaluation arrives after completion
                    merged = json.loads(row["result"] or "{}") | result
                    db.execute(
                        "UPDATE changes SET result=?,updated_at=? WHERE id=?",
                        (json.dumps(merged), now(), id),
                    )
                return
            stamp = now()
            phases = json.loads(row["phases"]) + [{"phase": state, "at": stamp}]
            merged = json.loads(row["result"] or "{}") | (result or {})
            db.execute(
                "UPDATE changes SET state=?,phases=?,reason=COALESCE(?,reason),result=?,"
                "updated_at=? WHERE id=?",
                (
                    state,
                    json.dumps(phases),
                    reason,
                    json.dumps(merged) if merged else None,
                    stamp,
                    id,
                ),
            )
            self.log(
                db,
                row["actor"],
                row["experiment_id"],
                f"profile_change_{state}" if state in TERMINAL else "profile_change_phase",
                reason or state,
            )

    def close_changes(self, state, reason, experiment_id=None):
        """Changes left open when their worker ends or disappears never stay pending."""
        with self.connect() as db:
            rows = db.execute(
                "SELECT id,experiment_id FROM changes WHERE state NOT IN "
                "('completed','cancelled','failed','interrupted')"
            ).fetchall()
        for row in rows:
            if experiment_id in (None, row["experiment_id"]):
                self.advance_change(row["id"], state, reason)

    def active(self):
        with self.connect() as db:
            return [
                dict(r)
                for r in db.execute(
                    "SELECT id,state FROM experiments WHERE state NOT IN "
                    "('completed','cancelled','failed','interrupted')"
                )
            ]

    def page(self, table, limit=50, cursor=None, run_id=None):
        assert table in {"experiments", "events", "activity"}
        if not 1 <= limit <= 200:
            raise Conflict("invalid_request", "Límite inválido", 422)
        after = 2**63 - 1
        if cursor:
            try:
                value = json.loads(base64.urlsafe_b64decode(cursor))
                if (
                    value[:2] != [table, run_id]
                    or type(value[2]) is not int
                    or not 0 < value[2] < 2**63
                ):
                    raise ValueError()
                after = value[2]
            except (ValueError, TypeError, IndexError):
                raise Conflict("invalid_cursor", "Cursor incompatible", 422) from None
        query = f"SELECT * FROM {table} WHERE seq<?"
        args = [after]
        if run_id:
            query += " AND experiment_id=?"
            args.append(run_id)
        with self.connect() as db:
            rows = [
                dict(r)
                for r in db.execute(query + " ORDER BY seq DESC LIMIT ?", (*args, limit + 1))
            ]
        next_cursor = (
            base64.urlsafe_b64encode(
                json.dumps([table, run_id, rows[limit - 1]["seq"]]).encode()
            ).decode()
            if len(rows) > limit
            else None
        )
        items = rows[:limit]
        if table == "events":
            items = [json.loads(r["body"]) for r in items]
        if table == "experiments":
            items = [self.get(r["id"]) for r in items]
        return {"items": items, "next_cursor": next_cursor}
