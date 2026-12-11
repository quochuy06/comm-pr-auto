FROM node:22.24.0-bookworm-slim@sha256:bb1bfa8eeb0ecbb463fc52f1b689d147b73f53cc57ab6cf0d22eb27504e27070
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
