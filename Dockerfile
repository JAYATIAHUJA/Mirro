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
