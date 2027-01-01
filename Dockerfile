FROM node:24-slim

WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci

COPY . .
RUN npm run build && mkdir -p /app/data

ENV NODE_ENV=production
ENV PORT=3001
ENV SIGNALFILL_DB_PATH=/app/data/signalfill.db
EXPOSE 3001

CMD ["node", "dist/server/index.js"]
