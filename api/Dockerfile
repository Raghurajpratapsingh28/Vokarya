FROM node:22.24.0-bookworm-slim@sha256:c88745c2d38bc82ba20d2bdfdb18423b1d2b8968dbcfc6dbae140044ed14b31e AS node-base

FROM postgres:17.12-bookworm@sha256:b05ed042e6779f57c6a9b67eb475035c254a7ac8b6dfb1280491aa5bd83da3b8 AS database
# The entrypoint only needs its Go privilege helper when starting as root.
RUN rm /usr/local/bin/gosu
USER postgres

FROM database AS migration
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
# The runtime only needs the Node executable. Strip the inherited package
# managers and their dependency trees from the final container filesystem.
RUN rm -rf /usr/local/lib/node_modules/npm /usr/local/lib/node_modules/corepack /opt/yarn-* \
 && rm -f /usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/corepack /usr/local/bin/yarn /usr/local/bin/yarnpkg
ENV NODE_ENV=production
COPY --from=build /app/node_modules node_modules
COPY --from=build /app/dist dist
COPY package.json .
USER node
CMD ["node", "dist/api/src/server.js"]
