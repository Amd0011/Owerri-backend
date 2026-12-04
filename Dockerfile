FROM oven/bun:1-slim
WORKDIR /app
COPY server.js index.html ./
ENV PORT=3000
EXPOSE 3000
CMD ["bun", "run", "server.js"]
