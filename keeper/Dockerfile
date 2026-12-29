FROM node:20-alpine AS builder
WORKDIR /app/keeper
COPY keeper/package.json keeper/package-lock.json ./
RUN npm ci
COPY keeper/tsconfig.json ./
COPY keeper/src ./src
COPY keeper/thresholds.json ./
RUN npm run build

FROM node:20-alpine
WORKDIR /app/keeper
ENV NODE_ENV=production
ENV KEEPER_STATE_PATH=/data/state.json
ENV KEEPER_DEPLOYMENT_PATH=/app/deployments/xlayer-196.json
ENV KEEPER_INTERVAL_SECONDS=180
COPY --from=builder /app/keeper/package.json /app/keeper/package-lock.json ./
RUN npm ci --omit=dev
COPY --from=builder /app/keeper/dist ./dist
COPY --from=builder /app/keeper/thresholds.json ./thresholds.json
COPY deployments/xlayer-196.json /app/deployments/xlayer-196.json
RUN mkdir -p /data && chown -R node:node /app /data
USER node
VOLUME ["/data"]
CMD ["node", "dist/cli.js", "run", "--daemon", "--execute"]
