import json
from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Depends, Header, Query, Request
from fastapi.responses import StreamingResponse

from twin.assistant import AssistantQuestion, answer, ensure_ready
from twin.calibration_status import CalibrationStatus
from twin.calibration_status import status as calibration_status
from twin.contracts import ApiError, Operation
from twin.experiment_contracts import (
    Activity,
    Experiment,
    Page,
    PreparedLoad,
    PreviewRequest,
    StartExperiment,
)
from twin.experiment_coordinator import ROOT
from twin.experiment_store import Conflict
from twin.forecasts import Forecast
from twin.forecasts import read as read_forecasts
from twin.lifecycle import Lifecycle
from twin.lifecycle import read as read_lifecycle
from twin.observation import observe, window_results
from twin.observation_contracts import Observation, ObservedWindows
from twin.observation_queries import query_page, request_detail
from twin.profile_changes import PauseSummary, ProfileChange, ProfileChangeRequest, pauses
from twin.profile_changes import request as request_change
from twin.scenarios import (
    Scenario,
    ScenarioRequest,
    ScenarioSource,
    calculate,
    read,
    recent,
    sources,
)


def router(authorize):
    def actor(
        request: Request, x_actor_id: Annotated[str, Header(pattern=r"^[a-zA-Z0-9_-]{1,200}$")]
    ):
        request.state.actor_id = x_actor_id
        return x_actor_id

    api = APIRouter(
        prefix="/api/v1",
        dependencies=[Depends(authorize), Depends(actor)],
        responses={
            401: {"model": ApiError},
            404: {"model": ApiError},
            409: {"model": ApiError},
            422: {"model": ApiError},
            503: {"model": ApiError},
        },
    )

    def service(request: Request):
        return request.app.state.experiments

    def slots():
        selection = json.loads((ROOT / "config/inference-selection.json").read_text())
        return {name: p["max_num_seqs"] for name, p in selection["profiles"].items()}

    def engine_control(request: Request):
        # The container deployment reads results; the engine is only driven natively.
        if request.app.state.read_only:
            raise Conflict(
                "read_only_deployment",
                "Esta instalación es de consulta. Los ensayos y los cambios de perfil "
                "se ejecutan desde la instalación nativa en Apple Silicon.",
            )

    control = [Depends(engine_control)]

    @api.post("/loads/preview", response_model=PreparedLoad, dependencies=control)
    def prepare(body: PreviewRequest, request: Request):
        return service(request).prepare(request.state.actor_id, body.load_name)

    @api.post("/experiments", status_code=202, response_model=Operation, dependencies=control)
    def start(body: StartExperiment, request: Request, idempotency_key: Annotated[UUID, Header()]):
        return service(request).submit(
            request.state.actor_id, str(idempotency_key), body.model_dump(mode="json")
        )

    @api.get("/experiments", response_model=Page[Experiment])
    def experiments(
        request: Request,
        limit: Annotated[int, Query(ge=1, le=200)] = 50,
        state: str | None = None,
        profile: str | None = None,
        since: str | None = None,
        until: str | None = None,
        cursor: Annotated[str | None, Query(max_length=2048)] = None,
    ):
        return query_page(
            service(request).store,
            "experiments",
            limit=limit,
            cursor=cursor,
            state=state,
            profile=profile,
            since=since,
            until=until,
        )

    @api.get("/experiments/{id}", response_model=Experiment)
    def detail(id: UUID, request: Request):
        return service(request).store.get(str(id))

    @api.post(
        "/experiments/{id}/stop", status_code=202, response_model=Operation, dependencies=control
    )
    def stop(id: UUID, request: Request, idempotency_key: Annotated[UUID, Header()]):
        store = service(request).store
        operation = store.stop(request.state.actor_id, str(idempotency_key), str(id))
        return store.operation(operation)

    @api.get("/operations/{id}", response_model=Operation)
    def operation(id: UUID, request: Request):
        return service(request).store.operation(str(id))

    @api.get("/experiments/{id}/requests", response_model=Page[dict])
    def events(
        id: UUID,
        request: Request,
        limit: Annotated[int, Query(ge=1, le=200)] = 50,
        state: str | None = None,
        from_s: Annotated[float, Query(ge=0, allow_inf_nan=False)] = 0,
        to_s: Annotated[float | None, Query(gt=0, allow_inf_nan=False)] = None,
        cursor: Annotated[str | None, Query(max_length=2048)] = None,
    ):
        store = service(request).store
        store.get(str(id))
        return query_page(
            store,
            "events",
            limit=limit,
            cursor=cursor,
            run_id=str(id),
            state=state,
            from_s=from_s,
            to_s=to_s,
        )

    @api.get("/activity", response_model=Page[Activity])
    def activity(
        request: Request,
        experiment_id: UUID | None = None,
        action: str | None = None,
        actor: str | None = None,
        since: str | None = None,
        until: str | None = None,
        limit: Annotated[int, Query(ge=1, le=200)] = 50,
        cursor: Annotated[str | None, Query(max_length=2048)] = None,
    ):
        return query_page(
            service(request).store,
            "activity",
            limit=limit,
            cursor=cursor,
            run_id=str(experiment_id) if experiment_id else None,
            action=action,
            actor=actor,
            since=since,
            until=until,
        )

    @api.get("/calibration", response_model=CalibrationStatus)
    def calibration(request: Request):
        return calibration_status()

    @api.get("/scenarios/sources", response_model=list[ScenarioSource])
    def scenario_sources(request: Request):
        return sources()

    @api.post("/scenarios", status_code=201, response_model=Scenario)
    def scenario(body: ScenarioRequest, request: Request):
        return calculate(body, request.state.actor_id)

    @api.get("/scenarios", response_model=list[Scenario])
    def scenarios(request: Request, limit: Annotated[int, Query(ge=1, le=50)] = 20):
        return recent(limit)

    @api.get("/scenarios/{id}", response_model=Scenario)
    def scenario_detail(id: UUID, request: Request):
        return read(str(id))

    @api.post("/profile-changes", status_code=202, response_model=Operation, dependencies=control)
    def change(
        body: ProfileChangeRequest, request: Request, idempotency_key: Annotated[UUID, Header()]
    ):
        return request_change(service(request), request.state.actor_id, str(idempotency_key), body)

    @api.get("/profile-changes", response_model=list[ProfileChange])
    def changes(
        request: Request,
        experiment_id: UUID | None = None,
        limit: Annotated[int, Query(ge=1, le=50)] = 20,
    ):
        return service(request).store.changes(limit, str(experiment_id) if experiment_id else None)

    @api.get("/profile-changes/pauses", response_model=PauseSummary)
    def change_pauses(request: Request):
        return pauses(service(request).store)

    @api.get("/profile-changes/{id}", response_model=ProfileChange)
    def change_detail(id: UUID, request: Request):
        return service(request).store.change(str(id))

    @api.post(
        "/assistant",
        response_class=StreamingResponse,
        responses={200: {"content": {"application/x-ndjson": {}}}},
    )
    async def assistant(body: AssistantQuestion, request: Request):
        coordinator = service(request)
        await ensure_ready(coordinator)
        return StreamingResponse(
            answer(coordinator, body, request.state.actor_id),
            media_type="application/x-ndjson",
        )

    @api.get("/observation", response_model=Observation)
    def observation(request: Request):
        return observe(service(request))

    @api.get("/experiments/{id}/windows", response_model=ObservedWindows)
    def windows(
        id: UUID,
        request: Request,
        from_s: Annotated[float, Query(ge=0, allow_inf_nan=False)] = 0,
        to_s: Annotated[float | None, Query(gt=0, allow_inf_nan=False)] = None,
    ):
        return window_results(service(request).store, str(id), from_s, to_s)

    @api.get("/experiments/{id}/forecasts", response_model=list[Forecast])
    def forecasts(id: UUID, request: Request):
        return read_forecasts(service(request), id)

    @api.get("/experiments/{id}/lifecycle", response_model=Lifecycle)
    def lifecycle(
        id: UUID,
        request: Request,
        after: Annotated[int, Query(ge=0)] = 0,
        limit: Annotated[int, Query(ge=1, le=2000)] = 500,
    ):
        return read_lifecycle(service(request), str(id), after, limit, slots())

    @api.get("/experiments/{id}/requests/{source_row}", response_model=dict)
    def event(id: UUID, source_row: int, request: Request):
        return request_detail(service(request).store, str(id), source_row)

    return api
