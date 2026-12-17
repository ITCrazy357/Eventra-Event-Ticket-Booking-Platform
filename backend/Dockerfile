FROM node:22.23.2-bookworm-slim AS base
RUN apt-get update \
    && apt-get install -y --no-install-recommends ca-certificates openssl \
    && rm -rf /var/lib/apt/lists/*
WORKDIR /app

FROM base AS build
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY prisma7.config.ts tsconfig.json ./
COPY prisma ./prisma
COPY src ./src
RUN npm run build
COPY docker ./docker

FROM build AS migration
USER node
ENTRYPOINT ["node", "--require", "/app/docker/secrets.cjs"]
CMD ["docker/migrate.cjs"]

FROM build AS production-deps
RUN npm prune --omit=dev --no-audit --no-fund

FROM base AS runtime
ENV NODE_ENV=production
COPY --from=production-deps /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY --from=build /app/docker/secrets.cjs ./docker/secrets.cjs
COPY --from=build /app/package.json ./
USER node
EXPOSE 3000
ENTRYPOINT ["node", "--require", "/app/docker/secrets.cjs"]
CMD ["dist/main.js"]
