FROM node:26.15.1-bookworm-slim@sha256:91800df00693b328158b9ed5ed77eb28d63afdba500fed37789eed57dc17e214
WORKDIR /app
COPY --chown=node:node bundle/ ./
COPY --chown=node:node migrations/ ./migrations/
USER node
ENV NODE_ENV=production
EXPOSE 8080
ENTRYPOINT ["node", "start.mjs"]
CMD ["serve"]
