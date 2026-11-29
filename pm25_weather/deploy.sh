#!/usr/bin/env bash
set -Eeuo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")"
[[ ! -f .env ]] || { set -a; source .env; set +a; }
exec "${PM25_DEPLOY_PYTHON:-python3.13}" -B production_deploy.py "$@"
