import asyncio
import json
from types import SimpleNamespace
from uuid import uuid4

import httpx
import pytest
import twin.assistant as assistant
from twin.assistant import AssistantQuestion
from twin.experiment_coordinator import Coordinator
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
    monkeypatch.setattr(assistant, "recent", lambda limit: [])


@pytest.fixture
def records(tmp_path, monkeypatch):
    """A real store: a concurrent run, then a serial run changed to concurrent, then five serial."""
    monkeypatch.setattr(assistant, "recent", lambda limit: [])
    monkeypatch.setattr(assistant, "latest_details", lambda *_args: ([], []))
    coordinator = Coordinator(tmp_path / "store", lease=tmp_path / "lease", launcher=lambda *_: 0)
    store = coordinator.store
    runs = []
    for profile in ["concurrent", "serial", *["serial"] * 5]:
        manifest = {"load": {"name": "tuning-medium"}}
        preview = store.preview("operator", manifest, "hash", "tuning-medium")
        run = store.accept(
            "operator",
            str(uuid4()),
            {"preview_id": preview["id"], "profile": profile, "speed_multiplier": 1},
            lambda *_: None,
        )
        if len(runs) == 1:
            payload = {"experiment_id": run, "profile": "concurrent", "scenario_id": None}
            change = store.request_change("operator", str(uuid4()), payload, lambda: "serial")
            store.advance_change(change, "completed")
        store.finish(run, "completed", "verified", result={"observed_p95_ttft_ms": 9000})
        runs.append(run)
    return SimpleNamespace(coordinator=coordinator, store=store, runs=runs)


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


def test_tools_are_offered_only_when_one_can_run(monkeypatch, quiet_context):
    seen = []

    def model(request):
        seen.append(json.loads(request.content))
        return sse(chunk({"content": "Serial."}))

    use_model(monkeypatch, model)
    collect(SimpleNamespace(store=Store()), "¿Dónde veo la previsión de la próxima ventana?")
    collect(SimpleNamespace(store=Store()), "¿Y si se duplica la carga?")
    collect(SimpleNamespace(store=Store()), "¿Cuándo fue el último concurrente?")
    assert "tools" not in seen[0]
    names = [[t["function"]["name"] for t in s["tools"]] for s in seen[1:]]
    assert names == [["calcular_escenario", "buscar_ensayos"]] * 2
    assert seen[0]["messages"][0] == seen[1]["messages"][0]


def test_a_scenario_asked_outside_a_load_question_is_refused(monkeypatch, quiet_context):
    seen, ran = [], []

    def model(request):
        seen.append(json.loads(request.content))
        if len(seen) == 1:
            arguments = '{"factor_carga": 2}'
            call = {"index": 0, "id": "c1", "function": {"name": "calcular_escenario"}}
            return sse(
                chunk(
                    {
                        "tool_calls": [
                            call | {"function": call["function"] | {"arguments": arguments}}
                        ]
                    }
                )
            )
        return sse(chunk({"content": "Serial."}))

    use_model(monkeypatch, model)
    monkeypatch.setattr(assistant, "scenario_tool", lambda *args: ran.append(args) or "ok")
    collect(SimpleNamespace(store=Store()), "¿Cuál fue el último ensayo?")
    assert "trata de la carga" in seen[1]["messages"][-1]["content"] and ran == []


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
    # The answer keeps the tools so llama.cpp reuses the prompt, but may not call them again.
    assert seen[1]["tools"] == seen[0]["tools"] and seen[1]["tool_choice"] == "none"
    assert seen[1]["messages"][-1] == {
        "role": "tool",
        "tool_call_id": "c1",
        "content": "serial 30 s, concurrent 12 s",
    }
    assert any(e["type"] == "status" for e in events)
    assert events[-1]["sources"] == ["Últimos ensayos", "escenario nuevo"]


def test_context_names_the_last_run_of_each_profile_beyond_the_newest_five(records):
    facts, _ = assistant.context(records.coordinator)
    newest = facts.split("Últimos ensayos (más reciente primero):")[1].split("El último")[0]
    assert "inicio en concurrent" not in newest
    first = records.store.get(records.runs[0])
    assert f"El último ensayo que arrancó en concurrent fue el del {assistant.summary(first)}." in (
        facts
    )
    assert "El último ensayo con cambio de perfil fue el del" in facts
    assert "pasó de serial a concurrent a las" in facts


def test_open_run_travels_with_the_question_and_scenarios_only_with_load(monkeypatch, records):
    seen = []

    def model(request):
        seen.append(json.loads(request.content))
        return sse(chunk({"content": "Concurrent."}))

    use_model(monkeypatch, model)
    monkeypatch.setattr(assistant, "recent", lambda limit: ["escenario"])
    monkeypatch.setattr(assistant, "scenario_line", lambda s: "- escenario de prueba")

    def ask(question, experiment_id=None):
        body = AssistantQuestion(
            question=question, page="experimentos", experiment_id=experiment_id
        )

        async def run():
            return [part async for part in assistant.answer(records.coordinator, body, "operator")]

        asyncio.run(run())
        return seen[-1]["messages"]

    opened = ask("¿Qué perfil tenía este ensayo?", records.runs[1])
    question = opened[-1]["content"]
    assert question.startswith("Ensayo que tengo abierto en pantalla")
    assert "inicio en serial" in question and "cambió a concurrent" in question
    assert "escenario de prueba" not in question
    assert ask("¿Y si se duplica la carga?")[-1]["content"].startswith(
        "Último escenario calculado:"
    )
    assert ask("¿Qué perfil recomiendas?")[0] == opened[0]


def test_search_runs_only_when_asked_for_and_follows_the_previous_question(monkeypatch, records):
    seen, searched = [], []

    def model(request):
        seen.append(json.loads(request.content))
        if len(seen) % 2:
            arguments = '{"perfil": "concurrent"}'
            call = {"index": 0, "id": "c1", "function": {"name": "buscar_ensayos"}}
            return sse(
                chunk(
                    {
                        "tool_calls": [
                            call | {"function": call["function"] | {"arguments": arguments}}
                        ]
                    }
                )
            )
        return sse(chunk({"content": "<tool_"}), chunk({"content": "call> buscar"}))

    def search(arguments, store):
        searched.append(arguments)
        return "Ensayos encontrados"

    use_model(monkeypatch, model)
    monkeypatch.setattr(assistant, "search_tool", search)

    def ask(question, history=()):
        body = AssistantQuestion(question=question, page="experimentos", history=list(history))

        async def run():
            return [
                json.loads(line)
                async for part in assistant.answer(records.coordinator, body, "operator")
                for line in part.decode().splitlines()
            ]

        return asyncio.run(run())

    ask("¿Qué perfil tenía este ensayo?")
    assert searched == [] and "No hace falta buscar" in seen[1]["messages"][-1]["content"]
    previous = [{"role": "user", "content": "¿y el último concurrente cuándo fue?"}]
    previous.append({"role": "assistant", "content": "No lo sé."})
    events = ask("búscalo", previous)
    assert searched == [{"perfil": "concurrent"}]
    assert {"type": "status", "text": "Buscando ensayos"} in events
    # A call written as text in the answer never reaches the operator.
    text = "".join(e["text"] for e in events if e["type"] == "delta")
    assert text == assistant.UNANSWERED
    assert events[-1]["sources"][-1] == "búsqueda de ensayos"


def test_context_says_when_no_run_was_launched_today(records, tmp_path):
    assert "Hoy se lanzaron 7 ensayos" in assistant.context(records.coordinator)[0]
    empty = Coordinator(tmp_path / "empty", lease=tmp_path / "lease", launcher=lambda *_: 0)
    assert "Hoy no se lanzó ningún ensayo." in assistant.context(empty)[0]


def test_search_finds_runs_by_start_or_applied_profile(records):
    found = assistant.search_tool({"perfil": "concurrent"}, records.store)
    assert found.count("\n- ") == 2
    assert "cambió a concurrent" in found.splitlines()[1]
    assert assistant.search_tool({"con_cambio": True, "limite": 3}, records.store).count("- ") == 1
    assert "Ningún" in assistant.search_tool({"carga": "Calibración"}, records.store)
    assert (
        assistant.search_tool({"carga": "ajuste · media", "limite": 2}, records.store).count("\n- ")
        == 2
    )
    assert "AAAA-MM-DD" in assistant.search_tool({"desde": "ayer"}, records.store)
    assert "completado" in assistant.search_tool({"estado": "completado"}, records.store)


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
