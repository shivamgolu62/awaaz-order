# Awaaz-Order — Hackathon-ready Dockerfile
FROM node:20-alpine

WORKDIR /app

# Install dependencies first (layer caching)
COPY package.json package-lock.json* ./
RUN npm ci --omit=dev 2>/dev/null || npm install --omit=dev

# Copy application source
COPY server.js ./
COPY src/ ./src/
COPY public/ ./public/

EXPOSE 3000

CMD ["node", "server.js"]