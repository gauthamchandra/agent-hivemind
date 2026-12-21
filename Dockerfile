FROM oven/bun:1.5.0@sha256:01967713f1169462f5d7a800801b3371a1061262bb44b9425a9049cee5d8eed8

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
