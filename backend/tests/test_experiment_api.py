import json
import os
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient
from twin.api import create_app
from twin.experiment_coordinator import Coordinator

TOKEN = "test-only-token-" * 4
HEADERS = {"Authorization": f"Bearer {TOKEN}", "X-Actor-ID": "real-operator"}


@pytest.fixture
def environment(tmp_path, monkeypatch):
    import twin.experiment_coordinator as module

    manifest = {"artifacts": {"exclusions.jsonl": {"sha256": "a" * 64}}}
    load = tmp_path / "load"
    load.mkdir()
    (load / "manifest.json").write_text(json.dumps(manifest))
    monkeypatch.setattr(module, "load_prepared", lambda *_, **__: (manifest, []))
    monkeypatch.setattr(module, "port_free", lambda: True)
    descriptors = []
    coordinator = Coordinator(
        tmp_path / "store",
        lease=tmp_path / "lease",
        loads={"calibration-smoke": load},
        launcher=lambda _, fd: descriptors.append(os.dup(fd)),
    )
    yield coordinator
    for fd in descriptors:
        os.close(fd)


def test_authenticated_lifecycle_survives_api_restart(environment):
    coordinator = environment
    with TestClient(create_app(TOKEN, coordinator)) as client:
        preview = client.post("/api/v1/loads/preview", headers=HEADERS, json={})
        assert preview.status_code == 200
        body = {
            "preview_id": preview.json()["id"],
            "profile": "serial",
            "speed_multiplier": 2,
            "accepted_exclusions_sha256": "a" * 64,
        }
        headers = HEADERS | {"Idempotency-Key": str(uuid4())}
        response = client.post("/api/v1/experiments", headers=headers, json=body)
        assert response.status_code == 202
        id = response.json()["id"]
        assert client.post("/api/v1/experiments", headers=headers, json=body).json()["id"] == id
        assert (
            client.post(
                "/api/v1/experiments", headers=headers, json=body | {"profile": "concurrent"}
            ).json()["code"]
            == "idempotency_conflict"
        )
        assert (
            client.post(
                "/api/v1/experiments",
                headers=HEADERS | {"Idempotency-Key": str(uuid4())},
                json=body,
            ).status_code
            == 409
        )
        assert (
            client.post(
                "/api/v1/experiments", headers=headers, json=body | {"actor_id": "spoof"}
            ).status_code
            == 422
        )
    restarted = Coordinator(coordinator.directory, lease=coordinator.lease, loads=coordinator.loads)
    with TestClient(create_app(TOKEN, restarted)) as client:
        assert (
            client.get("/api/v1/experiments/" + id, headers=HEADERS).json()["state"] == "accepted"
        )
        assert client.post("/api/v1/experiments", headers=headers, json=body).json()["id"] == id
        stopheaders = HEADERS | {"Idempotency-Key": str(uuid4())}
        stop = client.post(f"/api/v1/experiments/{id}/stop", headers=stopheaders)
        assert stop.status_code == 202 and stop.json()["kind"] == "experiment_stop"
        assert (
            client.post(f"/api/v1/experiments/{id}/stop", headers=stopheaders).json()["id"]
            == stop.json()["id"]
        )
        coordinator.store.event(id, {"source_row": 1, "state": "completed"})
        coordinator.store.phase(id, "draining")
        coordinator.store.finish(id, "cancelled", "verified drained")
        assert (
            client.get("/api/v1/operations/" + stop.json()["id"], headers=HEADERS).json()["state"]
            == "completed"
        )
        assert (
            client.get(f"/api/v1/experiments/{id}/requests", headers=HEADERS).json()["items"][0][
                "source_row"
            ]
            == 1
        )
        history = client.get("/api/v1/activity", headers=HEADERS).json()["items"]
        assert all(x["actor"] == "real-operator" for x in history)
        assert len([x for x in history if x["action"] == "rejected"]) == 3


@pytest.mark.parametrize(
    "method,path,body",
    [
        ("post", "/loads/preview", {}),
        ("post", "/experiments", {}),
        ("get", "/experiments", None),
        ("get", "/experiments/" + str(uuid4()), None),
        ("post", "/experiments/" + str(uuid4()) + "/stop", None),
        ("get", "/operations/" + str(uuid4()), None),
        ("get", "/activity", None),
        ("get", "/observation", None),
        ("get", "/calibration", None),
        ("get", "/scenarios/sources", None),
        ("post", "/scenarios", {}),
        ("get", "/scenarios", None),
        ("get", "/scenarios/" + str(uuid4()), None),
        ("post", "/profile-changes", {}),
        ("get", "/profile-changes", None),
        ("get", "/profile-changes/" + str(uuid4()), None),
        ("get", "/experiments/" + str(uuid4()) + "/windows", None),
        ("get", "/experiments/" + str(uuid4()) + "/requests/1", None),
    ],
)
def test_experiment_routes_require_secret_and_actor(environment, method, path, body):
    with TestClient(create_app(TOKEN, environment)) as client:
        response = client.request(method, "/api/v1" + path, json=body)
        assert response.status_code == 401
        assert (
            client.request(
                method, "/api/v1" + path, json=body, headers={"Authorization": f"Bearer {TOKEN}"}
            ).status_code
            == 422
        )
        assert TOKEN not in response.text


def test_read_only_deployment_rejects_engine_control(environment):
    coordinator = Coordinator(environment.directory, lease=environment.lease, read_only=True)
    with TestClient(create_app(TOKEN, coordinator, read_only=True)) as client:
        key = HEADERS | {"Idempotency-Key": str(uuid4())}
        attempts = [
            client.post("/api/v1/loads/preview", headers=HEADERS, json={}),
            client.post("/api/v1/experiments", headers=key, json={}),
            client.post(f"/api/v1/experiments/{uuid4()}/stop", headers=key),
            client.post("/api/v1/profile-changes", headers=key, json={}),
        ]
        assert {(r.status_code, r.json()["code"]) for r in attempts} == {
            (409, "read_only_deployment")
        }
        assert client.get("/api/v1/experiments", headers=HEADERS).status_code == 200
        assert client.get("/api/v1/activity", headers=HEADERS).status_code == 200
    assert not environment.lease.exists()
