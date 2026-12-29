# syntax=docker/dockerfile:1

# Build the frontend (dist/). The result is the same for every platform, so this stage
# always runs natively, also when building for several architectures.
FROM --platform=$BUILDPLATFORM node:24-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN --mount=type=cache,target=/root/.npm npm ci --no-audit --no-fund
COPY . .
RUN npm run build && mkdir /data

# Runtime: the server has no dependencies and runs directly with Node 24,
# so the image only needs server/ and the built app.
# No RUN in this stage: that keeps multi-platform builds free of emulation (QEMU).
FROM node:24-alpine
ENV NODE_ENV=production \
    PORT=8787 \
    SPOCKLY_DATA_DIR=/data
WORKDIR /app
COPY package.json ./
COPY server ./server
COPY --from=build /app/dist ./dist
# Shared journals live in /data (mount a volume there). Owned by the unprivileged node user.
COPY --from=build --chown=node:node /data /data
USER node
VOLUME /data
EXPOSE 8787
HEALTHCHECK --interval=30s --timeout=3s --start-period=5s \
  CMD wget -qO /dev/null "http://127.0.0.1:$PORT/" || exit 1
CMD ["node", "server/index.ts"]
