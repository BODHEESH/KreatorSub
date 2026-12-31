# One file, four images: --target migrate | api | worker | web
FROM node:24-bookworm-slim AS build
WORKDIR /app
RUN npm install -g pnpm@12.31.0
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml turbo.json tsconfig.base.json ./
COPY packages packages
COPY apps apps
# The web app fixes its API address and allowed media hosts at build time.
ARG API_INTERNAL_URL=http://api:4000
ARG CLOUDFRONT_DOMAIN=
ARG S3_UPLOAD_BUCKET=
ENV API_INTERNAL_URL=$API_INTERNAL_URL CLOUDFRONT_DOMAIN=$CLOUDFRONT_DOMAIN S3_UPLOAD_BUCKET=$S3_UPLOAD_BUCKET NEXT_STANDALONE=1 NEXT_TELEMETRY_DISABLED=1 NODE_ENV=production
RUN pnpm install --frozen-lockfile --prod=false && pnpm exec turbo run build
RUN pnpm --filter @kreator/api deploy --prod --legacy /out/api && pnpm --filter @kreator/workers deploy --prod --legacy /out/worker

FROM node:24-bookworm-slim AS base
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1
WORKDIR /app

FROM build AS migrate
WORKDIR /app/packages/database
USER node
CMD ["node", "node_modules/prisma/build/index.js", "migrate", "deploy"]

FROM base AS api
COPY --from=build --chown=node:node /out/api ./
RUN mkdir -p /data && chown node:node /data
USER node
ENV API_HOST=0.0.0.0
EXPOSE 4000
HEALTHCHECK --interval=15s --timeout=3s --start-period=20s CMD ["node", "-e", "fetch('http://127.0.0.1:4000/api/v1/health/ready').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"]
CMD ["node", "dist/main.js"]

FROM base AS worker
RUN apt-get update && apt-get install -y --no-install-recommends ffmpeg && rm -rf /var/lib/apt/lists/*
COPY --from=build --chown=node:node /out/worker ./
RUN mkdir -p /data && chown node:node /data
USER node
CMD ["node", "dist/main.js"]

FROM base AS web
COPY --from=build --chown=node:node /app/apps/web/.next/standalone ./
COPY --from=build --chown=node:node /app/apps/web/.next/static ./apps/web/.next/static
COPY --from=build --chown=node:node /app/apps/web/public ./apps/web/public
USER node
ENV HOSTNAME=0.0.0.0 PORT=3000
EXPOSE 3000
CMD ["node", "apps/web/server.js"]
