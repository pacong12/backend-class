# syntax=docker/dockerfile:1

# ── 1. Build: dependensi lengkap, generate Prisma Client, kompilasi TypeScript ──
FROM node:24-slim AS build
WORKDIR /app
COPY package.json package-lock.json prisma.config.ts ./
COPY prisma ./prisma
# postinstall menjalankan `prisma generate` (butuh schema di atas)
RUN npm ci
COPY tsconfig.json tsconfig.build.json nest-cli.json ./
COPY src ./src
RUN npm run build

# ── 2. Migrate: dipakai satu kali per rilis untuk `prisma migrate deploy` ──
FROM build AS migrate
CMD ["npx", "prisma", "migrate", "deploy"]

# ── 3. Dependensi produksi saja (dipangkas di stage terpisah agar layer besar tidak ikut ke image akhir) ──
# --legacy-peer-deps: Prisma CLI, Studio, engine migrasi, dll. tidak ikut terpasang sebagai peer
# dependency opsional @prisma/client — runtime hanya butuh @prisma/client + adapter-pg.
# --ignore-scripts aman: argon2 memakai binary prebuilt, Prisma Client sudah di-generate di stage build.
FROM node:24-slim AS prod-deps
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts --legacy-peer-deps && npm cache clean --force

# ── 4. Runtime ──
FROM node:24-slim AS runtime
ENV NODE_ENV=production
WORKDIR /app
COPY --from=build /app/package.json ./
COPY --from=prod-deps /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
USER node
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||3000)+'/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "dist/main.js"]
