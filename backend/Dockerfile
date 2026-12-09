# syntax=docker/dockerfile:1
# The remote server (backend/README.md). Build from the repository root: the server bundles the
# app's own pipeline and engine from src/lib.
#
#   docker build -f backend/Dockerfile -t yue2-server .
#   docker run --device /dev/dri --group-add "$(getent group render | cut -d: -f3)" \
#     -p 8787:8787 -v yue2-models:/models -e CORS_ORIGINS=https://example.github.io yue2-server

ARG BUN_VERSION=1.4.5

FROM oven/bun:${BUN_VERSION}-debian AS build
WORKDIR /repo/backend
COPY backend/package.json backend/bun.lock ./
RUN bun install --frozen-lockfile
COPY src/lib /repo/src/lib
COPY backend/ ./
RUN bun run build

FROM oven/bun:${BUN_VERSION}-debian
# Vulkan for Dawn (WebGPU): the loader and Mesa's drivers, RADV for AMD GPUs (lavapipe, on the
# CPU, comes along: far too slow for songs, enough to see the server start without a GPU)
RUN apt-get update \
	&& apt-get install -y --no-install-recommends ca-certificates libvulkan1 mesa-vulkan-drivers \
	&& rm -rf /var/lib/apt/lists/*
WORKDIR /app
# runtime dependencies only: webgpu (Dawn's native addon, loaded at run time, not bundled)
COPY backend/package.json backend/bun.lock ./
RUN bun install --frozen-lockfile --production
COPY --from=build /repo/backend/dist ./dist
RUN mkdir -p /models && chown bun:bun /models
ENV NODE_ENV=production PORT=8787 MODELS_DIR=/models
# model files (several GB): keep them across containers
VOLUME /models
EXPOSE 8787
USER bun
HEALTHCHECK --interval=30s --timeout=5s --start-period=30s \
	CMD bun -e "fetch('http://127.0.0.1:' + (process.env.PORT || 8787) + '/healthz').then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))"
CMD ["bun", "dist/index.js"]
