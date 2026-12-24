FROM node:22.24.0-bookworm-slim@sha256:c88745c2d38bc82ba20d2bdfdb18423b1d2b8968dbcfc6dbae140044ed14b31e AS development
WORKDIR /app
RUN mkdir /recordings && chown 1000:10001 /recordings && chmod 2750 /recordings
COPY package*.json ./
RUN npm ci --ignore-scripts --no-audit --no-fund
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
