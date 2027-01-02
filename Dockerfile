FROM node:22-alpine

LABEL org.opencontainers.image.source="https://github.com/jMaN4x4-bit/goodwork-mcp"
LABEL org.opencontainers.image.description="Zero-dep MCP server for ethical AI bounty hunting, spam filtering, and Net EV ROI scoring."
LABEL org.opencontainers.image.licenses="MIT"
LABEL io.modelcontextprotocol.server.name="io.github.jMaN4x4-bit/goodwork-mcp"

WORKDIR /app

COPY package.json LICENSE ./
COPY bin ./bin
COPY src ./src

ENV NODE_ENV=production
ENV HOST=0.0.0.0
ENV PORT=3000

USER node

EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=5s --start-period=5s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:' + (process.env.ACTOR_WEB_SERVER_PORT || process.env.ACTOR_STANDBY_PORT || process.env.PORT || 3000) + '/health').then((r) => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"

CMD ["node", "bin/goodwork.mjs", "http"]
