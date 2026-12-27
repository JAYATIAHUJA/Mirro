FROM node:22.18.0-alpine AS web-build
WORKDIR /web
COPY package.json package-lock.json ./
RUN npm ci
COPY index.html vite.config.ts tsconfig*.json ./
COPY src ./src
COPY public ./public
RUN npm run build

FROM caddy:2-alpine AS web
COPY --from=web-build /web/dist /srv
COPY deploy/Caddyfile /etc/caddy/Caddyfile

FROM node:22.18.0-alpine AS backend
WORKDIR /app
ENV HOME=/home/node
COPY backend/package.json backend/package-lock.json ./
RUN npm ci --omit=dev
COPY backend/src ./src
COPY backend/migrations ./migrations
USER node
CMD ["npm", "start"]

# Single container for managed hosts such as Render: the API serves the built web app too.
# Kept last so it is the default build target.
FROM node:22.18.0-alpine AS app
WORKDIR /app
ENV HOME=/home/node NODE_ENV=production HOST=0.0.0.0 MIRRO_STATIC_DIR=/app/public
COPY backend/package.json backend/package-lock.json ./
RUN npm ci --omit=dev
COPY backend/src ./src
COPY backend/migrations ./migrations
COPY --from=web-build /web/dist ./public
USER node
# Migrations take an advisory lock and skip applied steps, so running them on every start is safe.
CMD ["sh", "-c", "node src/migrate.ts && if [ -n \"$MIRRO_DEMO_PASSWORD\" ]; then node src/seed.ts; fi && exec node src/server.ts"]
