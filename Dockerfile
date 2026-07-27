# Outbreak Night — the whole rig in one container. The sidecar is the game
# server AND (since the one-origin hosting fix) serves the built client and
# the art/audio, so this image is the entire show minus its /data volume.
#
# node:26 to match the dev boxes — the sidecar runs its TypeScript raw
# (erasable syntax + .ts imports), no transpile step.
FROM node:26-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY index.html vite.config.ts tsconfig.json ./
COPY src ./src
RUN npm run build

FROM node:26-slim
ENV NODE_ENV=production
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev
# scripts/ rides along for `railway ssh` operations (book:links, book:reset,
# book:seal, recap:page); data/ is the committed lore/odds/tapes — the LIVE
# book + recaps live on the volume via BOOK_FILE/RECAP_DIR, never in-image
COPY sidecar ./sidecar
COPY src ./src
COPY scripts ./scripts
COPY data ./data
COPY assets ./assets
COPY --from=build /app/dist ./dist

# the server prefers BOOTH_PORT, then the platform's PORT, then 7777
CMD ["node", "sidecar/server.ts"]
