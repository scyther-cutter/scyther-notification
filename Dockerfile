FROM oven/bun:1.3-slim AS deps
WORKDIR /app
COPY package.json bun.lock ./
RUN bun install --frozen-lockfile --production --ignore-scripts

# Distroless instead of Bun's slim image: no apt, shell or Debian utilities, whose CVEs failed Trivy
# for packages the service never uses.
FROM gcr.io/distroless/cc-debian13:nonroot
WORKDIR /app
ENV NODE_ENV=production
COPY --from=deps /usr/local/bin/bun /usr/local/bin/bun
COPY --from=deps /app/node_modules ./node_modules
COPY package.json tsconfig.json ./
COPY src ./src
EXPOSE 8080
ENTRYPOINT ["/usr/local/bin/bun"]
CMD ["run", "src/main.ts"]
