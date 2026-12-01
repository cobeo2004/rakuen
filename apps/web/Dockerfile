FROM node:22-bookworm-slim

WORKDIR /app

RUN corepack enable

COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.json tsconfig.base.json ./
COPY apps ./apps
COPY packages ./packages

RUN pnpm install --frozen-lockfile
RUN pnpm --filter @rakuen/web build

EXPOSE 4173

CMD ["pnpm", "--filter", "@rakuen/web", "exec", "vite", "preview", "--host", "0.0.0.0", "--port", "4173"]
