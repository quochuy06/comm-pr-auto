FROM node:26.15.0-bookworm-slim@sha256:4a5807762790d6e489c993634938788d597859e636be4c5219f4f3690119ba2f
RUN apt-get update && apt-get install -y --no-install-recommends openssl ca-certificates ffmpeg \
    && rm -rf /var/lib/apt/lists/*
WORKDIR /app/backend
COPY --chown=node:node backend/package*.json ./
COPY --chown=node:node backend/prisma ./prisma
RUN npm ci && npx prisma generate
COPY --chown=node:node backend/src ./src
ENV NODE_ENV=production PORT=5000
USER node
EXPOSE 5000
CMD ["node", "src/server.js"]
