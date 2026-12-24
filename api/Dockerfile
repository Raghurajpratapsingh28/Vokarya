FROM node:22.24.0-bookworm-slim@sha256:c88745c2d38bc82ba20d2bdfdb18423b1d2b8968dbcfc6dbae140044ed14b31e AS node-base

FROM postgres:17.10-bookworm@sha256:9b18b78397054fce88a9552e9d5a3ad5bb7fd258c5b3cc1c5028e46373d6ea8f AS migration
WORKDIR /app
COPY --from=node-base /usr/local/bin/node /usr/local/bin/node
COPY package.json ./
COPY api/src/db/url.ts api/src/db/url.ts
COPY scripts/migrate.ts scripts/migrate.ts
USER postgres
ENTRYPOINT ["node", "--experimental-strip-types", "scripts/migrate.ts"]

FROM node-base AS development
WORKDIR /app
RUN mkdir /recordings && chown 1000:10001 /recordings && chmod 2750 /recordings
COPY package*.json ./
RUN npm ci --ignore-scripts --no-audit --no-fund
COPY api/src/db/url.ts api/src/db/url.ts
COPY prisma.config.ts tsconfig*.json ./
COPY prisma/schema.prisma prisma/schema.prisma
RUN npm run generate
COPY api/src api/src
COPY contracts contracts
USER node
CMD ["node", "--experimental-strip-types", "--watch", "api/src/server.ts"]

FROM development AS build
USER root
RUN npm run build && npm prune --omit=dev --ignore-scripts --no-audit --no-fund

FROM node:22.24.0-bookworm-slim@sha256:c88745c2d38bc82ba20d2bdfdb18423b1d2b8968dbcfc6dbae140044ed14b31e AS production
WORKDIR /app
RUN mkdir /recordings && chown 1000:10001 /recordings && chmod 2750 /recordings
ENV NODE_ENV=production
COPY --from=build /app/node_modules node_modules
COPY --from=build /app/dist dist
COPY package.json .
USER node
CMD ["node", "dist/api/src/server.js"]
