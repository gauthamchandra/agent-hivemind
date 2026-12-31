FROM oven/bun:1.3.4@sha256:7608db4aeb44f1fe8169cc8ec7055376b3013557b106407ccf092b00e426407d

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
