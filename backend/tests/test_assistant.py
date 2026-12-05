import asyncio
import json
from types import SimpleNamespace

import httpx
import pytest
import twin.assistant as assistant
from twin.assistant import AssistantQuestion
from twin.experiment_store import Conflict


class Store:
    def __init__(self, active=()):
        self._active = list(active)

    def active(self):
        return self._active

    def changes(self, limit, experiment_id):
        return []


def chunk(delta, finish=None):
    body = {"choices": [{"index": 0, "delta": delta, "finish_reason": finish}]}
    return f"data: {json.dumps(body)}\n\n"


def sse(*chunks):
    return httpx.Response(200, text="".join(chunks) + "data: [DONE]\n\n")


@pytest.fixture
def quiet_context(monkeypatch):
    monkeypatch.setattr(assistant, "context", lambda *_: ("hechos de prueba", ["Últimos ensayos"]))


def use_model(monkeypatch, handler):
    transport = httpx.MockTransport(handler)
    monkeypatch.setattr(
        assistant, "client", lambda: httpx.AsyncClient(base_url="http://model", transport=transport)
    )


def collect(coordinator, question="¿Qué perfil recomiendas?"):
    body = AssistantQuestion(question=question, page="servicio")

    async def run():
        return [
            json.loads(line)
            async for part in assistant.answer(coordinator, body, "operator")
            for line in part.decode().splitlines()
        ]

    return asyncio.run(run())


def test_refuses_while_an_experiment_runs(monkeypatch):
    use_model(monkeypatch, lambda request: httpx.Response(200, json={"status": "ok"}))
    coordinator = SimpleNamespace(store=Store(active=[{"id": "run", "state": "running"}]))
    with pytest.raises(Conflict) as error:
        asyncio.run(assistant.ensure_ready(coordinator))
    assert error.value.code == "assistant_busy" and error.value.status == 409


def test_reports_a_missing_model(monkeypatch):
    def down(request):
        raise httpx.ConnectError("refused")

    use_model(monkeypatch, down)
    with pytest.raises(Conflict) as error:
        asyncio.run(assistant.ensure_ready(SimpleNamespace(store=Store())))
    assert error.value.code == "assistant_unavailable" and error.value.status == 503


def test_streams_text_grounded_on_the_twin_records(monkeypatch, quiet_context):
    seen = []

    def model(request):
        seen.append(json.loads(request.content))
        return sse(chunk({"content": "Concurrent, "}), chunk({"content": "porque reduce el P95."}))

    use_model(monkeypatch, model)
    events = collect(SimpleNamespace(store=Store()))
    assert [e["text"] for e in events if e["type"] == "delta"] == [
        "Concurrent, ",
        "porque reduce el P95.",
    ]
    assert events[-1] == {"type": "done", "sources": ["Últimos ensayos"]}
    system = seen[0]["messages"][0]["content"]
    assert "hechos de prueba" in system and "No inventes cifras" in system
    assert all(text in system for text in assistant.PAGES.values())
    question = seen[0]["messages"][-1]["content"]
    assert question == "Estoy en la sección Servicio. ¿Qué perfil recomiendas?"
    assert "tools" not in seen[0]


def test_offers_the_scenario_tool_only_for_questions_about_load(monkeypatch, quiet_context):
    seen = []

    def model(request):
        seen.append(json.loads(request.content))
        return sse(chunk({"content": "Serial."}))

    use_model(monkeypatch, model)
    collect(SimpleNamespace(store=Store()), "¿Qué perfil tiene menos P95?")
    collect(SimpleNamespace(store=Store()), "¿Y si se duplica la carga?")
    assert "tools" not in seen[0]
    assert seen[1]["tools"][0]["function"]["name"] == "calcular_escenario"


def test_runs_the_scenario_tool_then_answers_without_tools(monkeypatch, quiet_context):
    seen, calls = [], []

    def model(request):
        payload = json.loads(request.content)
        seen.append(payload)
        if len(seen) == 1:
            call = {"index": 0, "id": "c1", "function": {"name": "calcular_escenario"}}
            return sse(
                chunk({"tool_calls": [call | {"function": call["function"] | {"arguments": ""}}]}),
                chunk(
                    {"tool_calls": [{"index": 0, "function": {"arguments": '{"factor_carga":'}}]}
                ),
                chunk({"tool_calls": [{"index": 0, "function": {"arguments": " 2}"}}]}),
                chunk({}, "tool_calls"),
            )
        return sse(chunk({"content": "Con el doble de carga, concurrent."}))

    def tool(arguments, actor):
        calls.append((arguments, actor))
        return "serial 30 s, concurrent 12 s"

    use_model(monkeypatch, model)
    monkeypatch.setattr(assistant, "scenario_tool", tool)
    events = collect(SimpleNamespace(store=Store()), "¿Y si se duplica la carga?")
    assert calls == [({"factor_carga": 2}, "operator")]
    assert "tools" not in seen[1]
    assert seen[1]["messages"][-1] == {
        "role": "tool",
        "tool_call_id": "c1",
        "content": "serial 30 s, concurrent 12 s",
    }
    assert any(e["type"] == "status" for e in events)
    assert events[-1]["sources"] == ["Últimos ensayos", "escenario nuevo"]


def test_chunks_without_choices_are_skipped(monkeypatch, quiet_context):
    def model(request):
        return sse('data: {"timings": {}}\n\n', chunk({"content": "Serial."}))

    use_model(monkeypatch, model)
    events = collect(SimpleNamespace(store=Store()))
    assert [e["type"] for e in events] == ["delta", "done"]


def test_a_dropped_model_ends_with_an_error_event(monkeypatch, quiet_context):
    def model(request):
        raise httpx.ReadTimeout("slow")

    use_model(monkeypatch, model)
    events = collect(SimpleNamespace(store=Store()))
    assert events == [{"type": "error", "message": "El modelo del asistente dejó de responder."}]


def test_requests_to_act_get_a_fixed_reply_without_the_model(monkeypatch, quiet_context):
    def model(request):
        raise AssertionError("an action request must not reach the model")

    use_model(monkeypatch, model)
    events = collect(SimpleNamespace(store=Store()), "Cambia el perfil a concurrent")
    assert events[0] == {"type": "delta", "text": assistant.REFUSAL}
    assert events[-1] == {"type": "done", "sources": []}
    assert not assistant.asks_to_act("¿Cuándo cambia el perfil el gemelo?")


def test_only_orders_about_the_service_count_as_requests_to_act():
    for question in (
        "Cambia el perfil a concurrent",
        "Por favor, para el ensayo",
        "¿Puedes reiniciar el motor?",
        "Lanza un experimento con la carga alta",
    ):
        assert assistant.asks_to_act(question), question
    for question in (
        "¿Para qué sirve el perfil concurrent?",
        "Haz un resumen de hoy",
        "¿Qué pasa si se duplica la carga?",
        "¿Cuándo conviene pasar a concurrent?",
    ):
        assert not assistant.asks_to_act(question), question


def test_scenario_tool_rejects_factors_outside_the_simulator():
    assert "entre 0.5 y 2" in assistant.scenario_tool({"factor_carga": 3}, "operator")
    assert "número" in assistant.scenario_tool({"factor_carga": "mucho"}, "operator")


def test_question_contract_limits_history_and_pages():
    with pytest.raises(ValueError):
        AssistantQuestion(question="hola", page="otra")
    with pytest.raises(ValueError):
        AssistantQuestion(
            question="hola",
            page="resumen",
            history=[{"role": "user", "content": "x"}] * 7,
        )


def test_loads_and_reasons_are_written_as_the_interface_shows_them():
    assert assistant.load_label("test-day2-medium") == "Test día 2 · media"
    assert assistant.load_label("calibration-high-low") == "Calibración · alta→baja"
    assert assistant.load_label("calibration-smoke") == "Prueba breve · 500 s"
    assert assistant.load_label("otra-carga") == "otra-carga"
    reason = "Worker absent; engine port verified free. No automatic replay."
    assert "Worker" not in assistant.es(reason)
