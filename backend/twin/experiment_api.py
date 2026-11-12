from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Depends, Header, Query, Request

from twin.contracts import ApiError, Operation
from twin.experiment_contracts import (
    Activity,
    Experiment,
    Page,
    PreparedLoad,
    PreviewRequest,
    StartExperiment,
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

    @api.post("/loads/preview", response_model=PreparedLoad)
    def prepare(body: PreviewRequest, request: Request):
        return service(request).prepare(request.state.actor_id)

    @api.post("/experiments", status_code=202, response_model=Operation)
    def start(body: StartExperiment, request: Request, idempotency_key: Annotated[UUID, Header()]):
        return service(request).submit(
            request.state.actor_id, str(idempotency_key), body.model_dump(mode="json")
        )

    @api.get("/experiments", response_model=Page[Experiment])
    def experiments(
        request: Request,
        limit: Annotated[int, Query(ge=1, le=200)] = 50,
        cursor: Annotated[str | None, Query(max_length=512)] = None,
    ):
        return service(request).store.page("experiments", limit, cursor)

    @api.get("/experiments/{id}", response_model=Experiment)
    def detail(id: UUID, request: Request):
        return service(request).store.get(str(id))

    @api.post("/experiments/{id}/stop", status_code=202, response_model=Operation)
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
        cursor: Annotated[str | None, Query(max_length=512)] = None,
    ):
        store = service(request).store
        store.get(str(id))
        return store.page("events", limit, cursor, str(id))

    @api.get("/activity", response_model=Page[Activity])
    def activity(
        request: Request,
        experiment_id: UUID | None = None,
        limit: Annotated[int, Query(ge=1, le=200)] = 50,
        cursor: Annotated[str | None, Query(max_length=512)] = None,
    ):
        return service(request).store.page(
            "activity", limit, cursor, str(experiment_id) if experiment_id else None
        )

    return api
