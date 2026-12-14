# syntax=docker/dockerfile:1.7

FROM node:24-alpine AS dependencies
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --ignore-scripts

FROM dependencies AS build
COPY tsconfig.json nest-cli.json prisma.config.ts ./
COPY src ./src
RUN npm run build

FROM node:24-alpine AS production-dependencies
WORKDIR /app
COPY package.json package-lock.json ./
COPY tools/prune-optional-peers.mjs ./tools/
RUN npm ci --omit=dev --ignore-scripts && node tools/prune-optional-peers.mjs
COPY --from=build /app/node_modules/.prisma ./node_modules/.prisma

FROM dependencies AS migrate
COPY prisma.config.ts ./
COPY src/shared/utils/database-url.utils.ts ./src/shared/utils/
COPY src/database/prisma ./src/database/prisma
RUN DATABASE_URL=postgresql://build:build@localhost:5432/build npx prisma version > /dev/null
USER node
CMD ["npx", "prisma", "migrate", "deploy"]

FROM node:24-alpine AS runtime
ENV NODE_ENV=production SERVICE_ENVIRONMENT=production
WORKDIR /app
RUN apk add --no-cache tini
COPY --from=production-dependencies --chown=node:node /app/node_modules ./node_modules
COPY --from=build --chown=node:node /app/dist ./dist
COPY --chown=node:node package.json ./
COPY --chown=node:node docs/api ./docs/api
USER node
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s CMD node -e "fetch('http://127.0.0.1:'+(process.env.APP_PORT||3000)+'/health/live').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
ENTRYPOINT ["/sbin/tini", "--"]
CMD ["node", "dist/main.api.js"]
