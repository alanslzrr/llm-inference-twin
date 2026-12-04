import os
import secrets
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Annotated
from uuid import uuid4

from fastapi import Depends, FastAPI, Header, HTTPException, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse, Response
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from prometheus_client import CONTENT_TYPE_LATEST, CollectorRegistry, Gauge, generate_latest
from starlette.exceptions import HTTPException as StarletteHTTPException

from twin.contracts import ApiError, Health, OperatorContext, SystemStatus
from twin.experiment_api import router
from twin.experiment_coordinator import ROOT, Coordinator
from twin.experiment_store import Conflict

bearer = HTTPBearer(auto_error=False)


def create_app(
    token: str | None = None, coordinator=None, read_only: bool | None = None
) -> FastAPI:
    @asynccontextmanager
    async def lifespan(app: FastAPI):
        configured = token if token is not None else os.environ.get("TWIN_INTERNAL_TOKEN", "")
        if len(configured) < 32 or not configured.isascii():
            raise RuntimeError("TWIN_INTERNAL_TOKEN must contain at least 32 ASCII characters")
        app.state.token = configured
        app.state.read_only = (
            read_only if read_only is not None else os.environ.get("TWIN_READ_ONLY") == "1"
        )
        app.state.experiments = coordinator or Coordinator(
            Path(os.environ.get("TWIN_EXPERIMENT_STORAGE", str(ROOT / "storage/experiments"))),
            read_only=app.state.read_only,
        )
        app.state.experiments.start()
        try:
            yield
        finally:
            app.state.experiments.close()

    app = FastAPI(
        title="Inference Twin internal API",
        version="1.0.0",
        lifespan=lifespan,
        docs_url=None,
        redoc_url=None,
        openapi_url=None,
    )
    registry = CollectorRegistry()
    Gauge(
        "twin_backend_up",
        "Backend process available; does not imply inference readiness",
        registry=registry,
    ).set(1)

    @app.middleware("http")
    async def request_identity(request: Request, call_next):
        request.state.request_id = uuid4()
        response = await call_next(request)
        response.headers["X-Request-ID"] = str(request.state.request_id)
        response.headers["Cache-Control"] = "no-store"
        return response

    @app.exception_handler(StarletteHTTPException)
    async def http_error(request: Request, exc: StarletteHTTPException):
        code = {401: "unauthorized", 404: "not_found", 405: "method_not_allowed"}.get(
            exc.status_code, "request_rejected"
        )
        body = ApiError(code=code, message=str(exc.detail), request_id=request.state.request_id)
        return JSONResponse(
            body.model_dump(mode="json"), status_code=exc.status_code, headers=exc.headers
        )

    @app.exception_handler(Conflict)
    async def experiment_error(request: Request, exc: Conflict):
        actor = getattr(request.state, "actor_id", None)
        if actor:
            request.app.state.experiments.store.reject(actor, exc.code)
        return JSONResponse(
            ApiError(
                code=exc.code, message=exc.message, request_id=request.state.request_id
            ).model_dump(mode="json"),
            status_code=exc.status,
        )

    @app.exception_handler(RequestValidationError)
    async def validation_error(request: Request, exc: RequestValidationError):
        actor = getattr(request.state, "actor_id", None)
        if actor:
            request.app.state.experiments.store.reject(actor, "invalid_request")
        # Do not reflect request bodies or credentials in errors.
        body = ApiError(
            code="invalid_request",
            message="Request does not match the contract",
            request_id=request.state.request_id,
        )
        return JSONResponse(body.model_dump(mode="json"), status_code=422)

    def authorize(
        request: Request,
        credentials: Annotated[HTTPAuthorizationCredentials | None, Depends(bearer)],
    ):
        if (
            credentials is None
            or not credentials.credentials.isascii()
            or not secrets.compare_digest(credentials.credentials, request.app.state.token)
        ):
            raise HTTPException(
                401, "Internal authentication required", headers={"WWW-Authenticate": "Bearer"}
            )

    @app.get("/healthz", response_model=Health)
    def health():
        return Health()

    @app.get(
        "/api/v1/system",
        response_model=SystemStatus,
        dependencies=[Depends(authorize)],
        responses={401: {"model": ApiError}},
    )
    def system():
        return SystemStatus()

    @app.get(
        "/api/v1/operator-context",
        response_model=OperatorContext,
        dependencies=[Depends(authorize)],
        responses={401: {"model": ApiError}, 422: {"model": ApiError}},
    )
    def operator_context(
        x_actor_id: Annotated[str, Header(pattern=r"^[a-zA-Z0-9_-]{1,200}$")],
    ):
        return OperatorContext(actor_id=x_actor_id)

    @app.get("/metrics", dependencies=[Depends(authorize)], include_in_schema=False)
    def metrics():
        return Response(generate_latest(registry), media_type=CONTENT_TYPE_LATEST)

    app.include_router(router(authorize))
    return app


app = create_app()
