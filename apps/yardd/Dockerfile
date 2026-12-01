FROM node:22-bookworm-slim

WORKDIR /app

RUN corepack enable

COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.json tsconfig.base.json ./
COPY apps ./apps
COPY packages ./packages

RUN pnpm install --frozen-lockfile
RUN pnpm exec tsc -b apps/yardd/tsconfig.json

ENV NODE_ENV=production
ENV YARDD_PORT=8787
EXPOSE 8787

CMD ["node", "apps/yardd/dist/index.js"]
