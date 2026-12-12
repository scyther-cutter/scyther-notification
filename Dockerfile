FROM oven/bun:1.3-slim AS deps
WORKDIR /app
COPY package.json bun.lock ./
RUN bun install --frozen-lockfile --production --ignore-scripts

# Distroless em vez da imagem slim do Bun: sem apt, shell nem utilitários do Debian, que o Trivy
# reprovava por CVEs de pacotes que o serviço nunca usa. Mesmo padrão da scyther-api.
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
