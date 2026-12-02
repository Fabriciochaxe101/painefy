FROM node:22-alpine AS builder
WORKDIR /app

COPY package*.json ./
RUN npm ci

COPY tsconfig.json ./
COPY src ./src
RUN npm run build

FROM node:22-alpine AS runner
WORKDIR /app
ENV NODE_ENV=production

COPY package*.json ./
RUN npm ci --omit=dev

COPY --from=builder /app/dist ./dist

HEALTHCHECK --interval=30s --timeout=5s --start-period=25s --retries=3 \
  CMD node -e "const fs=require('fs'),os=require('os'),p=require('path');const f=process.env.WORKER_HEARTBEAT_FILE||p.join(os.tmpdir(),'painefy-worker-alive');const s=fs.statSync(f);if(Date.now()-s.mtimeMs>90000)process.exit(1);"

CMD ["npm", "run", "start"]
