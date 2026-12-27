# syntax=docker/dockerfile:1
# The remote server (backend/README.md) with the engine that makes its songs (blood/README.md). Build from the root of the
# repository, with the C++ engine's source there: git submodule update --init vendor/Ruach_Studio
#
#   docker build -f backend/Dockerfile -t yue2-server .
#   docker run --device /dev/dri --group-add "$(getent group render | cut -d: -f3)" \
#     -p 8787:8787 -v yue2-models:/models -e CORS_ORIGINS=https://example.github.io yue2-server
#
# The engine is under the AGPL with additional terms (blood/NOTICE.md), and so is an image with it in it.

ARG BUN_VERSION=1.4.5
# only for the engine's build scripts: nothing of it is in the image
FROM oven/bun:${BUN_VERSION}-slim AS bun

# 26.04: the shader compiler of 24.04 is too old
FROM ubuntu:26.04 AS tools
RUN apt-get update \
	&& apt-get install -y --no-install-recommends ca-certificates clang cmake curl g++ git glslc libvulkan-dev make spirv-headers \
	&& rm -rf /var/lib/apt/lists/*
ARG BLOOD_VERSION=0.0.23
ARG BLOOD_X86_64=22bc7b4896607dfc0d69dab91db54416b94367b81646e77d12054f682866ec9a
ARG BLOOD_ARM64=d91624e00ac7560d213b17b6e0e44bd147710971a15a4fbd6985bf6efb506d7e
RUN case "$(uname -m)" in \
		x86_64) host=linux-x86_64 sum=$BLOOD_X86_64 ;; \
		aarch64) host=linux-arm64 sum=$BLOOD_ARM64 ;; \
		*) echo "no Blood for $(uname -m)" >&2; exit 1 ;; \
	esac \
	&& curl -fsSL -o /tmp/blood.tar.gz "https://github.com/anomalyco/blood/releases/download/v$BLOOD_VERSION/blood-$BLOOD_VERSION-$host.tar.gz" \
	&& echo "$sum  /tmp/blood.tar.gz" | sha256sum -c - \
	&& mkdir -p /opt/blood && tar -xzf /tmp/blood.tar.gz -C /opt/blood && rm /tmp/blood.tar.gz
ENV PATH="/opt/blood:$PATH"
WORKDIR /repo

FROM tools AS server
COPY backend/package.blood backend/package.lock backend/
COPY backend/src backend/src
RUN cd backend && blood pkg fetch && mkdir -p out && blood build server.main -o out/yue2-server

FROM tools AS engine
COPY --from=bun /usr/local/bin/bun /usr/local/bin/bun
COPY blood blood
RUN cd blood && bun kernels/vulkan/build.ts && blood pkg fetch && mkdir -p out && blood build vkcli.main -o out/yue2

# the C++ engine, for stems, notes, and GPUs that Blood's own shaders do not do on
FROM engine AS library
COPY static/studio/swift-f0 static/studio/swift-f0
COPY vendor/Ruach_Studio vendor/Ruach_Studio
# Files to compile at once. Docker's machine may have little memory, and 2 GB are not enough for many. The C++ library's build runs
# as many shader compilers in each of its jobs as it sees processors: it sees only so many
ARG JOBS=2
RUN taskset -c "0-$((JOBS - 1))" bun blood/ggmlengine/build.ts -j "$JOBS" -DGGML_NATIVE=OFF

FROM ubuntu:26.04
# curl downloads the model files. Vulkan: the loader and Mesa's drivers, RADV for AMD GPUs
RUN apt-get update \
	&& apt-get install -y --no-install-recommends ca-certificates curl libgomp1 libvulkan1 mesa-vulkan-drivers \
	&& rm -rf /var/lib/apt/lists/* \
	&& userdel --remove ubuntu && useradd --uid 1000 --create-home yue2 \
	&& mkdir -p /models && chown yue2:yue2 /models
WORKDIR /app
COPY --from=server /repo/backend/out/yue2-server ./
COPY --from=engine /repo/blood/out/yue2 ./
COPY --from=engine /repo/blood/kernels/vulkan/spirv ./kernels/vulkan/spirv
COPY --from=library /repo/blood/out/yue2-ggml.so ./
COPY blood/LICENSE blood/LICENSE-ADDITIONAL-TERMS.md blood/NOTICE.md ./
ENV PORT=8787 MODELS_DIR=/models
# model files (several GB): keep them across containers
VOLUME /models
EXPOSE 8787
USER yue2
HEALTHCHECK --interval=30s --timeout=5s --start-period=30s \
	CMD curl -fsS -o /dev/null "http://127.0.0.1:$PORT/healthz"
ENTRYPOINT ["/app/yue2-server"]
