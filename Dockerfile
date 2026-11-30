FROM node:24-bookworm-slim AS base
WORKDIR /app
COPY package.json package-lock.json ./
COPY apps/web/package.json apps/web/package.json
COPY apps/desktop/package.json apps/desktop/package.json
COPY packages/contracts/package.json packages/contracts/package.json
COPY packages/domain/package.json packages/domain/package.json
COPY packages/server/package.json packages/server/package.json
COPY packages/ui/package.json packages/ui/package.json
RUN npm ci
COPY . .

FROM base AS development
CMD ["npm", "run", "dev", "-w", "@minuform/web", "--", "--hostname", "0.0.0.0"]

FROM base AS production
ENV NODE_ENV=production
RUN npm run build -w @minuform/web
USER node
CMD ["npm", "run", "start", "-w", "@minuform/web", "--", "--hostname", "0.0.0.0"]
