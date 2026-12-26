#!/usr/bin/env bash
# One time setup on Ubuntu. Run from the unzipped project folder:
#   cd ~/halo && sudo bash server/deploy/install.sh
set -euo pipefail

# Refuse to run from anywhere but the project folder. Run from a home directory,
# the old version copied everything it found there into /opt/halo.
SRC="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
cd "$SRC"
grep -q '"name": *"halo-names"' package.json 2>/dev/null || { echo "This is not the Halo project folder: $SRC"; exit 1; }
[ -f server/index.ts ] || { echo "server/index.ts is missing from $SRC"; exit 1; }

id halo >/dev/null 2>&1 || useradd --system --home /var/lib/halo --shell /usr/sbin/nologin halo
mkdir -p /opt/halo /var/lib/halo /etc/halo

# Only the project's own files, listed by name. Anything else that happens to sit
# next to them stays where it is.
rm -rf /opt/halo/server /opt/halo/src /opt/halo/public
for f in server src public package.json package-lock.json tsconfig.json index.html vite.config.ts netlify.toml README.md; do
  [ -e "$f" ] && cp -R "$f" /opt/halo/
done

# Only the API's own dependencies: the wallet and build packages belong to the site,
# which is built elsewhere and served by Netlify. Keeps this box small and quiet.
cd /opt/halo && npm ci --omit=dev

[ -f /etc/halo/halo.env ] || cp "$SRC/server/deploy/halo.env.example" /etc/halo/halo.env
chown -R halo:halo /var/lib/halo /opt/halo
cp "$SRC/server/deploy/halo-api.service" /etc/systemd/system/halo-api.service
systemctl daemon-reload
systemctl enable --now halo-api
systemctl restart halo-api
sleep 2 && curl -s http://127.0.0.1:8787/api/health && echo
echo "Registry version: $(curl -s http://127.0.0.1:8787/api/state | head -c 10)"
echo "Edit /etc/halo/halo.env (ALLOWED_ORIGINS, LATCH_*) if needed, then: sudo systemctl restart halo-api"
