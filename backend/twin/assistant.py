"""Consultation assistant: a small CPU model answers from the twin's own records.

It never touches the engine. It answers only while no experiment runs, so its CPU and memory
use cannot leak into a measurement, and its only tool is the scenario simulator, which works on
loads already recorded.

The answer is streamed as NDJSON events: "delta" (a piece of text), "status" (the twin is
calculating), "done" (with the records the answer rests on) and "error".
"""

import asyncio
import json
import os
import re
from collections import Counter
from collections.abc import AsyncIterator
from datetime import UTC, datetime
from typing import Literal

import httpx
from pydantic import Field

from twin.contracts import Contract
from twin.experiment_store import Conflict
from twin.forecasts import read as read_forecasts
from twin.observation import window_results
from twin.observation_queries import query_page
from twin.scenarios import ScenarioRequest, calculate, recent, sources

Page = Literal["resumen", "servicio", "flujo", "experimentos", "gemelo", "actividad"]

# What each section of the interface shows, with the panel names the operator sees. Without it
# the model invents sections when asked where to find something.
PAGES = {
    "resumen": "Resumen: estado del motor y del gemelo, y en Resultados las ventanas medidas del "
    "último ensayo.",
    "servicio": "Servicio: previsión de la próxima ventana y recomendación vigente en Cambio de "
    "perfil, además de Configuración del motor y Perfiles.",
    "flujo": "Flujo: escena de las peticiones por la cola, el motor y las respuestas, en vivo o "
    "reproduciendo un ensayo terminado.",
    "experimentos": "Experimentos: Nuevo experimento para preparar y lanzar un ensayo, Ejecución "
    "para seguirlo e Historial con todos los ensayos y filtros. Al abrir un ensayo se ven sus "
    "ventanas y el TTFT de cada petición.",
    "gemelo": "Gemelo: Simulador de escenarios para calcular a mano qué pasaría con otra carga, "
    "historial de escenarios, y Calibración y validación.",
    "actividad": "Actividad: registro de cada acción con su fecha, actor y resultado, incluidos "
    "los cambios de perfil.",
}

SYSTEM = """Eres el asistente de consulta de LLM Inference Twin, un gemelo digital de un servicio \
local de inferencia. Respondes a un operador técnico en español, en tres frases como máximo y \
solo sobre lo que pregunta.
Usa solo las SECCIONES y los DATOS de abajo y los resultados de la herramienta. Si un dato no \
aparece, dilo. No inventes cifras ni tendencias. Da las cifras con su unidad. Si el gemelo \
responde «no evaluable», di que no puede estimarlo y por qué.
Si preguntan dónde ver algo, nombra la sección que lo muestra. No nombres secciones, pestañas \
ni menús que no estén en SECCIONES.
Si preguntan qué pasaría con más o menos carga, usa la herramienta calcular_escenario.

SECCIONES
{guide}

DATOS
{facts}"""

GUIDE = "\n".join(f"- {text}" for text in PAGES.values())

PROJECT = [
    "Motor: Qwen3-8B-4bit sobre vLLM-Metal en un MacBook Pro M4 Pro con 24 GiB. "
    "Contexto máximo de 2048 tokens por petición.",
    "Perfiles: serial atiende 1 secuencia a la vez y concurrent hasta 4. Cambiar de perfil "
    "pausa las llegadas, vacía la cola (límite de 90 s), reinicia el motor y reanuda la carga; "
    "casi toda la parada es el reinicio del motor. "
    "Solo se hace dentro de un ensayo y solo si el operador lo autoriza.",
    "Objetivo de servicio: P95 del tiempo hasta el primer token (TTFT) de 800 ms o menos. "
    "En las cargas medidas ningún perfil lo cumple con este equipo.",
    "Gemelo: simulador del planificador del motor calibrado con ensayos reales. En el test "
    "final, con la carga conocida, acertó el P95 con un error máximo del 8,3 % en serial y "
    "del 10,2 % en concurrent. Fuera del dominio calibrado responde «no evaluable». La previsión "
    "en vivo se hace al cerrar cada ventana de 600 s solo con lo ya observado.",
    "Copias de seguridad: el proyecto no programa copias automáticas. Se hacen a mano con la "
    "herramienta de copia del proyecto, que guarda las bases de datos, la calibración, los "
    "escenarios y los ensayos en un archivo comprimido y verificable.",
]

TOOLS = [
    {
        "type": "function",
        "function": {
            "name": "calcular_escenario",
            "description": "Simula con el gemelo la próxima ventana de 600 s con la última carga "
            "medida, multiplicando su ritmo de llegadas, y compara serial y concurrent.",
            "parameters": {
                "type": "object",
                "properties": {
                    "factor_carga": {
                        "type": "number",
                        "description": "Multiplicador del ritmo de llegadas, entre 0.5 y 2.",
                    },
                    "perfil_actual": {"type": "string", "enum": ["serial", "concurrent"]},
                },
                "required": ["factor_carga"],
            },
        },
    }
]

# The 2B model repeats any rule it is given, so a request to act gets a fixed reply instead.
# It must start with an order and name something the operator controls; "¿Para qué sirve el
# perfil?" or "Haz un resumen" still reach the model.
ORDER = re.compile(
    r"^\s*¿?\s*(?:por favor,?\s+)?(?:"
    r"(?:cambia|pasa|pon|aplica|lanza|ejecuta|inicia|arranca|det[eé]n|para|cancela|reinicia|"
    r"borra|elimina|restaura|autoriza)"
    r"|(?:puedes|podr[ií]as)\s+(?:cambiar|pasar|poner|aplicar|lanzar|ejecutar|iniciar|arrancar|"
    r"detener|parar|cancelar|reiniciar|borrar|eliminar|restaurar|autorizar)"
    r")\b(?!\s+(?:qu[eé]|cu[aá]ndo|c[oó]mo|d[oó]nde)\b)",
    re.I,
)
TARGET = re.compile(r"perfil|motor|ensayo|experimento|serial|concurrent|copia|datos|carga", re.I)
REFUSAL = (
    "Solo consulto los datos del gemelo; no puedo cambiar el perfil ni lanzar o detener ensayos. "
    "Esas acciones las decide el operador desde Servicio o Experimentos."
)

# The 2B model reaches for its tool too eagerly; only a question about load may use it.
LOAD_QUESTION = re.compile(
    r"carga|llegad|tr[aá]fico|petici|duplic|tripl|mitad|doble|escenario|aument|reduc", re.I
)

# Load names as the interface writes them: "test-day2-medium" is "Test día 2 · media".
STAGES = {"admission": "Admisión", "calibration": "Calibración", "tuning": "Ajuste", "test": "Test"}
LEVELS = {"low": "baja", "medium": "media", "high": "alta", "high-low": "alta→baja"}
LOAD_NAME = re.compile(r"([a-z]+)-(?:day(\d+)-)?(low|medium|high|high-low)")

# The small model reads plain Spanish far better than the internal codes.
TEXT = {
    "completed": "completado",
    "failed": "fallido",
    "interrupted": "interrumpido",
    "cancelled": "cancelado",
    "final": "final",
    "provisional": "provisional",
    "change": "cambiar",
    "keep": "mantener",
    "not_evaluable": "no evaluable",
    "evaluated": "evaluada",
    "improvement_exceeds_tolerance": (
        "el perfil propuesto reduce el P95 previsto más de un 15 % frente al actual"
    ),
    "no_profile_meets_slo": "ningún perfil alcanza el objetivo de 800 ms",
    "current_meets_slo": "el perfil actual ya cumple el objetivo",
    "difference_within_tolerance": "la mejora no supera el 15 % de tolerancia",
    "insufficient_sample": "menos de 100 envíos",
    "insufficient_samples": "menos de 100 envíos",
    "cut_by_pause": "cortada por un cambio de perfil",
    "window_open_or_pending": "ventana abierta o con peticiones pendientes",
    "observed_window_not_evaluable": "la ventana observada tras el cambio no se pudo evaluar",
    "outside_training_bounds": "fuera del dominio calibrado",
    "arrival_rate": "ritmo de llegadas",
    "input_tokens_per_second": "tokens de entrada por segundo",
    "output_tokens_per_second": "tokens de salida por segundo",
    # Reasons the worker records when a run ends; same wording as the Actividad section.
    "Replay and engine counters verified": "replay y contadores del motor verificados",
    "Replay invalid or engine verification failed; inspect retained evidence": (
        "replay inválido o verificación del motor fallida"
    ),
    "Admissions stopped; emitted requests resolved and engine released": (
        "envíos detenidos, peticiones resueltas y motor liberado"
    ),
    "Engine release not verified": "no se pudo verificar la liberación del motor",
    "Worker absent; engine port verified free. No automatic replay.": (
        "el proceso del ensayo desapareció; el puerto del motor quedó libre y no se repitió"
    ),
    "SystemExit: 1": "el proceso terminó con error (código 1)",
}


def es(code):
    if code and code.startswith("profile_not_evaluable:"):
        return f"{code.split(':', 1)[1]} queda fuera del dominio calibrado"
    return TEXT.get(code, code)


class AssistantTurn(Contract):
    role: Literal["user", "assistant"]
    content: str = Field(min_length=1, max_length=2000)


class AssistantQuestion(Contract):
    question: str = Field(min_length=1, max_length=500)
    page: Page
    history: list[AssistantTurn] = Field(default_factory=list, max_length=6)


def asks_to_act(question):
    return bool(ORDER.search(question) and TARGET.search(question))


def url():
    return os.environ.get("TWIN_ASSISTANT_URL", "http://127.0.0.1:8090")


def client():
    return httpx.AsyncClient(base_url=url(), timeout=httpx.Timeout(120, connect=3))


def seconds(ms):
    return f"{ms / 1000:.1f} s".replace(".", ",") if ms is not None else "sin dato"


def load_label(name):
    if not name:
        return "carga registrada"
    if name == "calibration-smoke":
        return "Prueba breve · 500 s"
    match = LOAD_NAME.fullmatch(name)
    if not match:
        return name
    stage, day, level = match.groups()
    return f"{STAGES.get(stage, stage)}{f' día {day}' if day else ''} · {LEVELS[level]}"


def stamp(value):
    return datetime.fromisoformat(value).astimezone().strftime("%d/%m %H:%M")


def experiment_line(item):
    load = (item.get("manifest") or {}).get("load", {}).get("name")
    profile = item["input"].get("profile")
    speed = item["input"].get("speed_multiplier")
    p95 = (item.get("result") or {}).get("observed_p95_ttft_ms")
    line = (
        f"- {stamp(item['created_at'])} · {load_label(load)} · inicio en {profile} ×{speed:g} "
        f"· {es(item['state'])}"
    )
    if p95 is not None:
        line += f" · P95 global {seconds(p95)}"
    if item["state"] in ("failed", "interrupted", "cancelled") and item.get("reason"):
        line += f" · motivo: {es(item['reason'])}"
    return line


def latest_details(coordinator, item):
    """Windows and last forecast of the latest run, with the recommendation spelled out."""
    lines, labels = [], []
    windows = window_results(coordinator.store, item["id"])["items"]
    if windows:
        labels.append("ventanas")
        lines.append("Ventanas del último ensayo:")
        for w in windows:
            state = "evaluable" if w.get("evaluable") else "no evaluable"
            reasons = ", ".join(es(r) for r in w.get("reasons") or [])
            lines.append(
                f"- {w['start_offset_s']:.0f}–{w['end_offset_s']:.0f} s · {es(w['status'])} · "
                f"{state}{f' ({reasons})' if reasons else ''} · envíos {w['sample_count']} · "
                f"P95 {seconds(w.get('observed_p95_ttft_ms'))}"
            )
    forecasts = read_forecasts(coordinator, item["id"])
    if forecasts:
        last = forecasts[-1]
        advice = last["recommendation"]
        labels.append("previsión")
        values = ", ".join(
            f"{name} {seconds((p.get('values') or {}).get('p95_ttft_ms'))}"
            if p.get("evaluable")
            else f"{name} no evaluable ({es(p.get('reason'))})"
            for name, p in last["profiles"].items()
        )
        target = (
            f"cambiar a {advice['profile']}"
            if advice["decision"] == "change"
            else f"mantener {last['current_profile']}"
        )
        reasons = ", ".join(
            f"{advice['profile']} reduce el P95 previsto más de un 15 % frente a "
            f"{last['current_profile']}"
            if r == "improvement_exceeds_tolerance" and advice.get("profile")
            else es(r)
            for r in advice["reasons"] + advice.get("limitations", [])
        )
        lines.append(
            f"Última previsión del gemelo (ventana {last['index'] + 1}, perfil actual "
            f"{last['current_profile']}): P95 previsto {values}. Recomendación vigente: {target}. "
            f"Motivos: {reasons}."
        )
    return lines, labels


def change_line(change):
    result = change.get("result") or {}
    timings = result.get("timings") or {}
    evaluation = result.get("evaluation") or {}
    line = (
        f"- {stamp(change['created_at'])} · {change['previous']} → {change['profile']} · "
        f"{es(change['state'])}"
    )
    if timings.get("restart_s") is not None:
        line += f" · reinicio {timings['restart_s']:.0f} s".replace(".", ",")
    if evaluation.get("state"):
        line += f" · evaluación posterior: {es(evaluation['state'])}"
        if evaluation.get("reason"):
            line += f" ({es(evaluation['reason'])})"
    return line


def unevaluable(profile):
    window = next((w for w in profile["windows"] if not w["evaluable"]), {})
    if window.get("outside"):
        return "fuera del dominio calibrado en " + ", ".join(es(v) for v in window["outside"])
    return es(window.get("reason")) or "sin motivo registrado"


def scenario_line(scenario):
    data = scenario["input"]
    rec = scenario["recommendation"]
    values = ", ".join(
        f"{p['profile']} {seconds(p['worst_p95_ttft_ms'])}"
        if p["evaluable"]
        else f"{p['profile']} no evaluable ({unevaluable(p)})"
        for p in scenario["profiles"]
    )
    target = f" a {rec['profile']}" if rec.get("profile") else ""
    return (
        f"- {stamp(scenario['created_at'])} · {load_label(scenario['source'].get('load_name'))} · "
        f"llegadas ×{data['load_factor']:g} · desde {data['current_profile']} · P95 previsto "
        f"{values} · decisión {es(rec['decision'])}{target}"
    )


def context(coordinator):
    """Plain facts for the prompt and the labels of what the answer can rest on.

    They do not depend on the section, so the system prompt only changes when the records do
    and llama.cpp can reuse it: about 15 s of prompt processing on CPU becomes 0.3 s.
    """
    store = coordinator.store
    lines = [*PROJECT, "Ensayo en curso: ninguno."]
    labels = []
    experiments = query_page(store, "experiments", limit=5)["items"]
    if experiments:
        labels.append("ensayos")
        lines.append("Últimos ensayos (más reciente primero):")
        lines += [experiment_line(e) for e in experiments]
        more, more_labels = latest_details(coordinator, experiments[0])
        lines += more
        labels += more_labels
    # Local calendar day; 200 runs is well above what a day of experiments can produce.
    today = datetime.now(UTC).astimezone().date()
    day = [
        e
        for e in query_page(store, "experiments", limit=200)["items"]
        if datetime.fromisoformat(e["created_at"]).astimezone().date() == today
    ]
    if day:
        states = Counter(e["state"] for e in day)
        lines.append(
            f"Hoy se lanzaron {len(day)} ensayos en total: "
            + ", ".join(f"{n} {es(state)}{'s' if n != 1 else ''}" for state, n in states.items())
            + "."
        )
        # Counting them is not enough: asked "what failed today", the model answered "nothing".
        unfinished = [e for e in day if e["state"] in ("failed", "interrupted", "cancelled")]
        if unfinished:
            lines.append("Ensayos de hoy que no terminaron bien:")
            lines += [experiment_line(e) for e in unfinished[:8]]
    changes = store.changes(3, None)
    if changes:
        labels.append("cambios de perfil")
        lines.append("Últimos cambios de perfil:")
        lines += [change_line(c) for c in changes]
    scenarios = recent(3)
    if scenarios:
        labels.append("escenarios")
        lines.append("Últimos escenarios calculados:")
        lines += [scenario_line(s) for s in scenarios]
    return "\n".join(lines), labels


def scenario_tool(arguments, actor):
    """Runs the simulator on the latest measured load with its arrivals scaled.

    The scenario is saved like any other, so the operator finds it later in Gemelo.
    """
    try:
        factor = float(arguments.get("factor_carga", 1))
    except (TypeError, ValueError):
        return "El factor de carga debe ser un número entre 0.5 y 2."
    if not 0.5 <= factor <= 2:
        return "El simulador solo admite factores de carga entre 0.5 y 2."
    found = sources()
    if not found:
        return "No hay ninguna carga medida que sirva de base para el escenario."
    source = found[0]
    profile = arguments.get("perfil_actual")
    profile = profile if profile in ("serial", "concurrent") else source["profile"]
    span = 600
    if factor > 1:
        # The faster clock consumes more of the registered load than the window it covers.
        span = min(600, int((source["duration_seconds"] - 600) / (factor - 1)))
    if span <= 0:
        return "La carga medida es demasiado corta para simular ese aumento."
    try:
        result = calculate(
            ScenarioRequest(
                source_run_id=source["run_id"],
                current_profile=profile,
                load_factor=factor,
                change_start_s=0,
                change_seconds=span,
                horizon_seconds=600,
            ),
            actor,
        )
    except Conflict as exc:
        return f"No se pudo calcular el escenario: {exc.message}"
    return (
        "Escenario calculado y guardado en Gemelo. "
        + scenario_line(result)[2:]
        + (
            f". El cambio de llegadas se aplica durante {span} s de la ventana."
            if span < 600
            else "."
        )
    )


def event(kind, **data):
    """One NDJSON line of the answer stream."""
    return (json.dumps({"type": kind, **data}, ensure_ascii=False) + "\n").encode()


async def ensure_ready(coordinator):
    """Refuses before streaming starts, so the client gets a plain JSON error and status."""
    if await asyncio.to_thread(coordinator.store.active):
        raise Conflict(
            "assistant_busy",
            "El asistente está disponible cuando no hay un ensayo en curso.",
            409,
        )
    try:
        async with client() as http:
            ready = (await http.get("/health")).status_code == 200
    except httpx.HTTPError:
        ready = False
    if not ready:
        raise Conflict(
            "assistant_unavailable",
            "El modelo del asistente no está en marcha.",
            503,
        )


async def stream(http, messages, tools):
    """Yields ('text', delta) while it arrives and ('calls', [...]) once it ends."""
    payload = {
        "messages": messages,
        "max_tokens": 400,
        "temperature": 0.2,
        "stream": True,
        "chat_template_kwargs": {"enable_thinking": False},
    }
    if tools:
        payload["tools"] = tools
    calls = {}
    async with http.stream("POST", "/v1/chat/completions", json=payload) as response:
        response.raise_for_status()
        async for line in response.aiter_lines():
            if not line.startswith("data: ") or line == "data: [DONE]":
                continue
            choices = json.loads(line[6:]).get("choices") or []
            if not choices:
                continue
            delta = choices[0].get("delta") or {}
            if delta.get("content"):
                yield "text", delta["content"]
            for call in delta.get("tool_calls") or []:
                slot = calls.setdefault(call["index"], {"id": "", "name": "", "arguments": ""})
                slot["id"] = call.get("id") or slot["id"]
                function = call.get("function") or {}
                slot["name"] += function.get("name") or ""
                slot["arguments"] += function.get("arguments") or ""
    yield "calls", [calls[i] for i in sorted(calls)]


async def answer(coordinator, body: AssistantQuestion, actor) -> AsyncIterator[bytes]:
    """Streams the answer: a first round that may call the tool, and a second one without tools.

    Store reads and the simulator are blocking, so they run in a thread and the API keeps
    serving the interface's polling meanwhile.
    """
    if asks_to_act(body.question):
        yield event("delta", text=REFUSAL)
        yield event("done", sources=[])
        return
    facts, labels = await asyncio.to_thread(context, coordinator)
    section = PAGES[body.page].split(":")[0]
    messages = [
        {"role": "system", "content": SYSTEM.format(guide=GUIDE, facts=facts)},
        *[turn.model_dump() for turn in body.history],
        # The section travels with the question to keep the system prompt identical.
        {"role": "user", "content": f"Estoy en la sección {section}. {body.question}"},
    ]
    try:
        async with client() as http:
            tools = TOOLS if LOAD_QUESTION.search(body.question) else None
            for attempt in range(2):
                calls = []
                async for kind, value in stream(http, messages, tools if attempt == 0 else None):
                    if kind == "text":
                        yield event("delta", text=value)
                    else:
                        calls = value
                if not calls:
                    break
                yield event("status", text="Calculando el escenario con el gemelo")
                messages.append(
                    {
                        "role": "assistant",
                        "content": "",
                        "tool_calls": [
                            {
                                "id": c["id"],
                                "type": "function",
                                "function": {"name": c["name"], "arguments": c["arguments"]},
                            }
                            for c in calls
                        ],
                    }
                )
                for call in calls:
                    try:
                        arguments = json.loads(call["arguments"] or "{}")
                    except json.JSONDecodeError:
                        arguments = {}
                    result = (
                        await asyncio.to_thread(scenario_tool, arguments, actor)
                        if call["name"] == "calcular_escenario"
                        else "Esa herramienta no existe."
                    )
                    messages.append({"role": "tool", "tool_call_id": call["id"], "content": result})
                labels = [*labels, "escenario nuevo"]
    except (httpx.HTTPError, json.JSONDecodeError):
        yield event("error", message="El modelo del asistente dejó de responder.")
        return
    yield event("done", sources=labels)
