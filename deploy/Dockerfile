FROM node:22-alpine AS build
WORKDIR /app
COPY package*.json ./
RUN npm ci --no-audit --no-fund
COPY index.html *.config.js ./
COPY public public
COPY src src
ARG VITE_SUPABASE_URL
ARG VITE_SUPABASE_ANON_KEY
ENV VITE_YFINANCE_BACKEND_URL=/api/prices
RUN npm run build

FROM node:22-alpine AS ai
WORKDIR /app
COPY --chown=node:node package.json ./
COPY --chown=node:node api/ai-interpret.js api/
COPY --chown=node:node deploy/server.mjs deploy/
USER node
CMD ["node", "deploy/server.mjs"]

FROM caddy:2-alpine AS web
COPY deploy/Caddyfile /etc/caddy/Caddyfile
COPY --from=build /app/dist /srv
