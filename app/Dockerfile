# syntax=docker/dockerfile:1
# Kvit – Abbild für amd64 und arm64. Fertig gebaut unter
# ghcr.io/bryggers/kvit, Start mit docker/docker-compose.yml.
FROM node:26-alpine AS quellen

WORKDIR /bau
COPY package.json package-lock.json ./
RUN npm ci

COPY . .

# `--target quellen` hält hier an: mit allen Werkzeugen, für den Lesetest
# (werkzeuge/lesen-pruefen/lauf.ts).
FROM quellen AS bau

# SvelteKit 3 prüft die Umgebung schon beim Bauen (src/env.ts). Beim Bau
# gibt es die echten Werte noch nicht, also steht hier ein Platzhalter.
# Weil alle Variablen `static: false` sind, landet davon nichts im Bundle:
# Die echten Werte liest der Server beim Start und prüft sie dann erneut.
ENV DATABASE_URL=postgres://bau@bau/bau PAPERLESS_URL=http://bau PAPERLESS_TOKEN=bau

RUN npm run build && npm prune --omit=dev

# Was zur Laufzeit niemand braucht: die zweite Fassung von pdf.js, PGlite
# (nur Entwicklung) und Typen. Spart rund 75 MB.
RUN cd node_modules \
    && rm -rf @electric-sql pdfjs-dist/build pdfjs-dist/web pdfjs-dist/types pdfjs-dist/image_decoders @anthropic-ai/sdk/src \
    && find . \( -name '*.d.ts' -o -name '*.d.mts' -o -name '*.map' \) -delete

FROM node:26-alpine

LABEL org.opencontainers.image.title="Kvit" \
      org.opencontainers.image.description="Begleiter für Paperless-ngx: meldet jedes neue Dokument und merkt sich, was noch zu tun ist" \
      org.opencontainers.image.source="https://github.com/bryggers/kvit" \
      org.opencontainers.image.licenses="AGPL-3.0-or-later"

WORKDIR /app

# TZ gilt für Uhrzeiten, Tage und die Nachtruhe.
ENV NODE_ENV=production \
    TZ=Europe/Berlin

# Nicht als root laufen. uid und gid 1001 sind fest, die Compose-Datei
# vergibt danach die Rechte am Volume mit den Geheimnissen.
RUN apk add --no-cache tzdata \
    && addgroup -g 1001 kvit && adduser -D -u 1001 -G kvit kvit

COPY --from=bau --chown=kvit:kvit /bau/build ./build
COPY --from=bau --chown=kvit:kvit /bau/node_modules ./node_modules
COPY --from=bau --chown=kvit:kvit /bau/drizzle ./drizzle
COPY --from=bau --chown=kvit:kvit /bau/package.json ./
COPY --from=bau --chown=kvit:kvit /bau/src/lib/server/db/migrate.ts ./src/lib/server/db/migrate.ts
COPY --chown=kvit:kvit --chmod=755 start.sh ./

USER kvit
EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=5s --start-period=60s --start-interval=2s --retries=3 \
    CMD wget -q -O /dev/null "http://127.0.0.1:${PORT:-3000}/gesundheit" || exit 1

CMD ["./start.sh"]
