#!/bin/sh
set -eu
cd "$(dirname "$0")/.."
python3 scripts/init_env.py
docker compose up -d --build --wait
exec uv run --locked --env-file .env uvicorn backend.mac_projects:app --host 127.0.0.1 --port 17861
