FROM node:22-alpine
WORKDIR /worker
COPY api.mjs heartbeat.mjs index.mjs ./
USER node
CMD ["node","index.mjs"]
