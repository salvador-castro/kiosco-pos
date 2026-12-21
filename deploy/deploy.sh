#!/usr/bin/env bash
# Despliega main en el VPS. Se corre desde el clon del repo: ./deploy/deploy.sh
# Orden: build → migraciones → recarga. Si el build o una migración fallan, sigue
# corriendo la versión anterior.
set -euo pipefail
cd "$(dirname "$0")/.."

git pull --ff-only
pnpm install --frozen-lockfile
NEXT_TELEMETRY_DISABLED=1 pnpm --filter @kiosco/web build
pnpm db:migrate
pm2 startOrReload deploy/ecosystem.config.cjs --update-env
pm2 save >/dev/null

for _ in $(seq 1 20); do
  if curl -fsS http://127.0.0.1:3010/api/health >/dev/null 2>&1; then
    echo "✔ kiosco-web $(git rev-parse --short HEAD) responde"
    exit 0
  fi
  sleep 1
done
echo "✖ kiosco-web no responde: pm2 logs kiosco-web" >&2
exit 1
