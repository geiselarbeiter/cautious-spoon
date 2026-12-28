#!/usr/bin/env bash
# Ersteinrichtung auf Ubuntu. Aufruf im Projektordner: sudo ./deploy/setup.sh <seiten-host> <proxy-host>
set -euo pipefail
[[ $EUID -eq 0 ]] || { echo "Bitte mit sudo starten."; exit 1; }
[[ $# -eq 3 ]] || { echo "Aufruf: sudo ./deploy/setup.sh neu.simada.click p.simada.click ADMINNAME"; exit 1; }
cd "$(dirname "$0")/.."

apt-get update
apt-get install -y docker.io docker-compose-v2
systemctl enable --now docker

printf 'SITE_HOST=%s\nPROXY_HOST=%s\n' "$1" "$2" > .env
mkdir -p data/games
chown -R 1000:1000 data

docker compose build
# Admin vor dem ersten Start anlegen (nur bei einer frischen Installation).
if [[ ! -f data/db.json ]]; then
  docker compose run --rm --no-deps app node src/admin-cli.js "$3"
fi
docker compose up -d
echo
echo "Fertig: https://$1"
