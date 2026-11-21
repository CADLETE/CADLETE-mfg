# CADLETE API. Build from the crm/ folder so the workspace packages are in context:
#   docker build -f apps/api/Dockerfile -t cadlete-api .
# NOT yet built or run: Docker was not available on the development machine
# when this was written. Verify before relying on it.
FROM node:22-slim AS build
WORKDIR /repo
COPY package.json package-lock.json ./
COPY apps/api/package.json apps/api/
COPY packages/shared/package.json packages/shared/
RUN npm ci --workspace @cadlete/api --include-workspace-root
COPY tsconfig.base.json ./
COPY packages/shared packages/shared
COPY apps/api apps/api
RUN cd apps/api && npx prisma generate && npm run build

FROM node:22-slim AS runtime
WORKDIR /repo
ENV NODE_ENV=production
COPY package.json package-lock.json ./
COPY apps/api/package.json apps/api/
COPY packages/shared/package.json packages/shared/
RUN npm ci --workspace @cadlete/api --omit=dev && npm cache clean --force
COPY --from=build /repo/apps/api/dist apps/api/dist
COPY apps/api/assets apps/api/assets
WORKDIR /repo/apps/api
RUN mkdir -p storage && chown -R node:node storage
USER node
EXPOSE 4000
VOLUME ["/repo/apps/api/storage"]
CMD ["node", "dist/index.js"]

# Migrations run from the build stage (which has the Prisma CLI), as a release step:
#   docker build -f apps/api/Dockerfile --target build -t cadlete-api-build .
#   docker run --rm -e DATABASE_URL=... -w /repo/apps/api cadlete-api-build npx prisma migrate deploy
