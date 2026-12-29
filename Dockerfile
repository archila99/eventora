# Eventora production image: one Node.js process that serves the API and the built frontend.
# The same image also applies migrations and runs the operator commands. See DEPLOYMENT.md.

ARG NODE_IMAGE=node:22.24.0-bookworm-slim@sha256:c88745c2d38bc82ba20d2bdfdb18423b1d2b8968dbcfc6dbae140044ed14b31e

# Both build stages produce plain JavaScript, so they run on the builder's own architecture.

# ---- Frontend ----
FROM --platform=$BUILDPLATFORM ${NODE_IMAGE} AS frontend
WORKDIR /app
COPY frontend/package.json frontend/package-lock.json frontend/
RUN npm --prefix frontend ci --no-audit --no-fund
COPY scripts scripts
COPY shared shared
COPY frontend frontend
# Embedded in the JavaScript that visitors download. Must be the same address as FRONTEND_URL.
ARG VITE_API_URL=https://eventora.alibekkerimov.dev
RUN VITE_API_URL="$VITE_API_URL" npm --prefix frontend run build

# ---- Backend ----
FROM --platform=$BUILDPLATFORM ${NODE_IMAGE} AS backend
RUN apt-get update && apt-get install -y --no-install-recommends openssl && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY backend/package.json backend/package-lock.json backend/
COPY backend/prisma backend/prisma
RUN npm --prefix backend ci --no-audit --no-fund
COPY scripts scripts
COPY shared shared
COPY backend backend
RUN cd backend && npx prisma generate && npm run build

# ---- Production ----
FROM ${NODE_IMAGE} AS production
# Prisma's engines need OpenSSL, which the slim image leaves out.
RUN apt-get update && apt-get install -y --no-install-recommends openssl && rm -rf /var/lib/apt/lists/*
WORKDIR /app/backend
COPY backend/package.json backend/package-lock.json ./
COPY backend/prisma prisma
# Installed here, not copied, because Prisma's engines differ between architectures.
RUN npm ci --omit=dev --no-audit --no-fund && npx prisma generate && npm cache clean --force
COPY --from=backend /app/backend/dist dist
COPY --from=frontend /app/frontend/dist public
# The server expects this folder. It stays empty: uploaded photos are in the database.
RUN mkdir uploads

ENV NODE_ENV=production HOST=0.0.0.0 PORT=3001 CHECKPOINT_DISABLE=1 PRISMA_HIDE_UPDATE_MESSAGE=1
# Everything above belongs to root, so the application can't change its own code.
USER node
EXPOSE 3001
# Readiness, including the database. Docker only reports this and never restarts a container because of it.
HEALTHCHECK --interval=30s --timeout=6s --start-period=30s --start-interval=2s --retries=3 \
  CMD ["node", "-e", "fetch(`http://127.0.0.1:${process.env.PORT}/api/health/db`).then(r => process.exit(r.ok ? 0 : 1), () => process.exit(1))"]
# Node.js itself is process 1, so it receives SIGTERM and shuts down in order.
CMD ["node", "dist/index.js"]
