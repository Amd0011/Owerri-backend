FROM oven/bun:1-slim
WORKDIR /app
# server.js resolves ../game/index.html, so it must live in /app/server/
COPY server/package.json ./server/
COPY server/server.js ./server/
COPY game/index.html ./game/index.html
ENV PORT=3000
ENV DB_PATH=/data/owerri.db
EXPOSE 3000
CMD ["bun", "run", "server/server.js"]
