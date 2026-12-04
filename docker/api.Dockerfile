# API Python en modo consulta: lee resultados y modelos, sin control del motor.
FROM python:3.12.5-slim-bookworm
COPY --from=ghcr.io/astral-sh/uv:0.11.13 /uv /usr/local/bin/uv
ENV UV_PROJECT_ENVIRONMENT=/app/.venv \
    UV_LINK_MODE=copy \
    UV_PYTHON_DOWNLOADS=never \
    PYTHONDONTWRITEBYTECODE=1
WORKDIR /app
COPY pyproject.toml uv.lock ./
RUN uv sync --locked --no-dev --no-install-project
COPY backend/twin backend/twin
COPY config config
COPY scripts scripts
RUN useradd --uid 10001 --no-create-home twin \
    && mkdir -p storage .local/runtime \
    && chown twin storage .local .local/runtime
USER twin
ENV PATH=/app/.venv/bin:$PATH \
    TWIN_READ_ONLY=1
EXPOSE 8001
CMD ["uvicorn", "twin.api:app", "--app-dir", "backend", "--host", "0.0.0.0", "--port", "8001"]
