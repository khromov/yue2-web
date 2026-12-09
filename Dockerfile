# syntax=docker/dockerfile:1
# The site (kernel.band): the prerendered app and the cloud's relay, a Bun server (adapter-bun).
# The cloud backend (backend/) is not in it: it runs on its GPU host and connects to this site.
#
#   docker build --build-arg GITHUB_SHA=$(git rev-parse HEAD) -t yue2-site .
#   docker run -p 3000:3000 -e BACKEND_TOKEN=… yue2-site
#
# Behind CapRover (nginx), the deploy workflow's target: set the app's container HTTP port to 3000,
# and BACKEND_TOKEN among its environment variables.

ARG BUN_VERSION=1.4.5

FROM oven/bun:${BUN_VERSION}-slim AS build
WORKDIR /app
COPY package.json bun.lock bunfig.toml ./
RUN bun install --frozen-lockfile
COPY . .
# The commit, for the footer and the backend's version check (no .git in here: src/lib/commit.ts)
ARG GITHUB_SHA=""
RUN GITHUB_SHA="$GITHUB_SHA" bun run build

FROM oven/bun:${BUN_VERSION}-slim
WORKDIR /app
# The built server imports nothing from node_modules (devDependencies are bundled, and the app's
# dependencies are the browser's): the build and package.json are all it needs
COPY --from=build /app/build ./build
COPY package.json ./
# Behind one reverse proxy (CapRover's nginx), which appends the visitor's address to
# X-Forwarded-For and sets X-Forwarded-Proto: the visitor's address is what the cloud's
# one-song-per-visitor rule counts (adapter-bun's settings; with Cloudflare in front as well,
# XFF_DEPTH=2)
ENV NODE_ENV=production \
	PORT=3000 \
	ADDRESS_HEADER=x-forwarded-for \
	XFF_DEPTH=1 \
	PROTOCOL_HEADER=x-forwarded-proto
EXPOSE 3000
USER bun
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s \
	CMD bun -e "fetch('http://127.0.0.1:' + process.env.PORT + '/').then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))"
CMD ["bun", "./build"]
