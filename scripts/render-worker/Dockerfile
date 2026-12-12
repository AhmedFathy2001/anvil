# syntax=docker/dockerfile:1

# The replay video render worker (scripts/render-worker/worker.mts): headless Chromium drawing clips'
# scene replays with SwiftShader (no GPU), ffmpeg for the final H.264 file. Runs apart from the site,
# on another box; it reaches the site only over HTTPS with RENDER_WORKER_SECRET.
#
#   docker build -f scripts/render-worker/Dockerfile -t anvil-render-worker .
#   docker run -d --name anvil-render-worker --restart unless-stopped \
#     --cpuset-cpus=<two cores> --cpus=2 --memory=3g --cpu-shares=256 \
#     -e RENDER_SITE_URL=https://anvilosrs.com -e RENDER_WORKER_SECRET=... \
#     -v anvil-render-cache:/cache anvil-render-worker
#
# Playwright's own image: Chromium and every library it needs, pinned with the playwright-core below.
FROM mcr.microsoft.com/playwright:v1.57.0-noble

RUN apt-get update \
  && apt-get install -y --no-install-recommends ffmpeg \
  && rm -rf /var/lib/apt/lists/*

WORKDIR /app
COPY package.json package-lock.json ./
# The site's packages (the page bundles the site's own viewer code; tsx and esbuild run the worker), and
# playwright-core to drive the browser (not a site dependency).
RUN npm ci --no-audit --no-fund && npm install --no-save --no-audit --no-fund playwright-core@1.57.0

COPY tsconfig.json ./
COPY src ./src
COPY scripts/render-worker ./scripts/render-worker

RUN mkdir -p /cache && chown pwuser:pwuser /cache
ENV NODE_ENV=production \
    RENDER_CACHE_DIR=/cache \
    RENDER_THREADS=2 \
    RENDER_NO_SANDBOX=1
USER pwuser

# nice: the box has other work; the worker can wait.
CMD ["nice", "-n", "10", "npx", "tsx", "scripts/render-worker/worker.mts"]
