import pytest
from fastapi.testclient import TestClient
from twin.api import create_app

TOKEN = "test-only-token-" * 4


@pytest.fixture
def client(tmp_path, monkeypatch):
    monkeypatch.setenv("TWIN_EXPERIMENT_STORAGE", str(tmp_path))
    with TestClient(create_app(TOKEN)) as client:
        yield client


def test_missing_configuration_fails_closed(monkeypatch):
    monkeypatch.delenv("TWIN_INTERNAL_TOKEN", raising=False)
    with pytest.raises(RuntimeError, match="TWIN_INTERNAL_TOKEN"):
        with TestClient(create_app()):
            pass


@pytest.mark.parametrize("path", ["/api/v1/system", "/metrics"])
@pytest.mark.parametrize("authorization", [None, "Bearer wrong", "Basic wrong"])
def test_internal_routes_require_secret(client, path, authorization):
    headers = {"Authorization": authorization} if authorization else {}
    response = client.get(path, headers=headers)
    assert response.status_code == 401
    assert response.json()["code"] == "unauthorized"
    assert response.json()["request_id"] == response.headers["x-request-id"]
    assert response.headers["cache-control"] == "no-store"
    assert TOKEN not in response.text


def test_service_health_does_not_claim_inference_readiness(client):
    assert client.get("/healthz").json() == {"status": "ok"}
    response = client.get("/api/v1/system", headers={"Authorization": f"Bearer {TOKEN}"})
    assert response.status_code == 200
    assert response.json() == {"api_version": "1", "status": "ok", "inference": "not_configured"}
    metrics = client.get("/metrics", headers={"Authorization": f"Bearer {TOKEN}"})
    assert "twin_backend_up 1.0" in metrics.text
    assert "ttft" not in metrics.text


def test_unimplemented_control_is_not_exposed(client):
    response = client.post("/api/v1/profile-changes", json={"actor_id": "spoofed"})
    assert response.status_code == 404
    assert response.json()["code"] == "not_found"
    assert client.get("/openapi.json").status_code == 404


def test_operator_context_requires_internal_secret_and_validated_actor(client):
    assert (
        client.get("/api/v1/operator-context", headers={"X-Actor-ID": "spoofed"}).status_code == 401
    )
    authorized = {"Authorization": f"Bearer {TOKEN}"}
    assert client.get("/api/v1/operator-context", headers=authorized).status_code == 422
    response = client.get(
        "/api/v1/operator-context", headers=authorized | {"X-Actor-ID": "operator-1"}
    )
    assert response.status_code == 200
    assert response.json()["actor_id"] == "operator-1"
    assert (
        client.get(
            "/api/v1/operator-context", headers=authorized | {"X-Actor-ID": "../invalid"}
        ).status_code
        == 422
    )
