FROM oven/bun:1.3.4

WORKDIR /app

COPY package.json bun.lock ./
RUN bun install --frozen-lockfile --ignore-scripts

COPY . .

RUN mkdir -p /app/.hivemind && chown -R bun:bun /app

ENV PORT=8080
ENV HOST=0.0.0.0

EXPOSE 8080

USER bun
CMD ["bun", "run", "src/index.ts"]
