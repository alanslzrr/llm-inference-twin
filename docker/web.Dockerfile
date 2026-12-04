# Aplicación Next.js con Better Auth; la base de operadores vive en el volumen de estado.
FROM node:24.21.0-bookworm-slim AS build
RUN apt-get update \
    && apt-get install -y --no-install-recommends python3 make g++ \
    && rm -rf /var/lib/apt/lists/*
RUN corepack enable && corepack prepare pnpm@10.30.3 --activate
ENV NEXT_TELEMETRY_DISABLED=1
WORKDIR /app/web
COPY web/package.json web/pnpm-lock.yaml ./
RUN pnpm install --frozen-lockfile
COPY web/ ./
RUN pnpm build && pnpm prune --prod

FROM node:24.21.0-bookworm-slim
ENV NODE_ENV=production \
    NEXT_TELEMETRY_DISABLED=1
RUN useradd --uid 10001 --no-create-home twin \
    && mkdir -p /app/storage \
    && chown twin /app/storage
WORKDIR /app/web
COPY --from=build --chown=twin /app/web ./
USER twin
EXPOSE 3000
CMD ["node", "node_modules/next/dist/bin/next", "start", "--hostname", "0.0.0.0", "--port", "3000"]
