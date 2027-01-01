FROM node:24-bookworm-slim
WORKDIR /app
COPY --chown=node:node package.json ./package.json
COPY --chown=node:node scripts ./scripts
COPY --chown=node:node shared ./shared
USER node
CMD ["node", "scripts/apify-role-rehearsal.mjs"]
