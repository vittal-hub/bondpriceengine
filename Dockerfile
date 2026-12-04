# Production image: compiled engine + API + dashboard, no dev tooling.
# Reproducible: base image pinned by digest, `npm ci` from committed lockfiles, exact versions.
#
# Two independent stages (server-build, web-build) are built in parallel by BuildKit. The
# server stage downloads production dependencies plus a tiny pinned compile toolchain
# (tools/build: TypeScript + @types) instead of the full dev/test tooling (~50 MB less).

ARG NODE_IMAGE=node:22.21.0-bookworm-slim@sha256:f9f7f95dcf1f007b007c4dcd44ea8f7773f931b71dc79d57c216e731c87a090b

# ---- server: production deps + a minimal compile toolchain (no test tooling) ---------------
FROM ${NODE_IMAGE} AS server-build
WORKDIR /app
COPY package.json package-lock.json .npmrc ./
RUN --mount=type=cache,target=/root/.npm npm ci --omit=dev --no-audit --no-fund
COPY tools/build/package.json tools/build/package-lock.json tools/build/.npmrc ./tools/build/
RUN --mount=type=cache,target=/root/.npm npm ci --prefix tools/build --no-audit --no-fund
COPY tsconfig.json tsconfig.build.json ./
COPY src ./src
# tsc finds type packages in /app/node_modules/@types, so the toolchain's are copied in.
RUN mkdir -p node_modules/@types  && cp -r tools/build/node_modules/@types/. node_modules/@types/  && tools/build/node_modules/.bin/tsc -p tsconfig.build.json

# ---- build the dashboard ------------------------------------------------------------------
FROM ${NODE_IMAGE} AS web-build
WORKDIR /app/web
COPY web/package.json web/package-lock.json web/.npmrc ./
RUN --mount=type=cache,target=/root/.npm npm ci --no-audit --no-fund
COPY web ./
RUN npm run build

# ---- runtime ------------------------------------------------------------------------------
FROM ${NODE_IMAGE} AS runtime
WORKDIR /app
ENV NODE_ENV=production \
    PORT=8080 \
    STATIC_DIR=web/dist

COPY package.json ./
COPY --from=server-build /app/node_modules ./node_modules
COPY --from=server-build /app/dist ./dist
COPY --from=web-build /app/web/dist ./web/dist
COPY data/sample ./data/sample
COPY --chmod=755 docker-entrypoint.sh /usr/local/bin/docker-entrypoint.sh

USER node
EXPOSE 8080
HEALTHCHECK --interval=10s --timeout=3s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||8080)+'/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
ENTRYPOINT ["docker-entrypoint.sh"]
CMD ["all"]
