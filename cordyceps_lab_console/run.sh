#!/usr/bin/with-contenv bashio
set -e

export PORT="${PORT:-3001}"
export HA_URL="${HA_URL:-http://supervisor/core}"
export HA_TOKEN="${HA_TOKEN:-${SUPERVISOR_TOKEN:-}}"

mkdir -p /data

node --import tsx server/migrate.ts

exec npm run server
