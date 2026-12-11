#!/usr/bin/env bash
# Nexus - installation sur une VM Debian (Freebox Delta)
# Usage : sudo bash install-delta.sh
# Le script est idempotent : on peut le relancer pour mettre a jour.

set -euo pipefail

REPO_URL="${REPO_URL:-https://github.com/louskyfly/nexus.git}"
APP_DIR="${APP_DIR:-/opt/nexus}"
NAS_SHARE="${NAS_SHARE:-//192.168.1.103/Volume_1}"
NAS_MNT="${NAS_MNT:-/mnt/nas}"
NODE_MAJOR="${NODE_MAJOR:-20}"
PORT="${PORT:-8787}"

log() { printf '\n\033[1;36m== %s\033[0m\n' "$*"; }

[ "$(id -u)" -eq 0 ] || { echo "Lance avec sudo."; exit 1; }

log "Paquets systeme"
apt-get update -qq
apt-get install -y -qq git curl ca-certificates cifs-utils sqlite3 openssl >/dev/null

log "Node.js $NODE_MAJOR"
if ! command -v node >/dev/null 2>&1; then
  curl -fsSL "https://deb.nodesource.com/setup_${NODE_MAJOR}.x" | bash - >/dev/null
  apt-get install -y -qq nodejs >/dev/null
fi
node -v

log "Utilisateur nexus"
id nexus >/dev/null 2>&1 || useradd -m -s /bin/bash nexus

log "Montage du NAS ($NAS_SHARE -> $NAS_MNT)"
mkdir -p "$NAS_MNT"
if ! grep -qs "$NAS_MNT" /etc/fstab; then
  echo "$NAS_SHARE $NAS_MNT cifs vers=1.0,guest,uid=nexus,gid=nexus,iocharset=utf8,file_mode=0664,dir_mode=0775,noperm,nofail,_netdev 0 0" >> /etc/fstab
fi
mountpoint -q "$NAS_MNT" || mount "$NAS_MNT" || echo "ATTENTION : montage NAS impossible pour l'instant"
ls "$NAS_MNT" | head -5 || true

log "Code source"
mkdir -p "$APP_DIR"
if [ -d "$APP_DIR/.git" ]; then
  git -C "$APP_DIR" pull --ff-only
else
  rm -rf "$APP_DIR"; git clone --depth 1 "$REPO_URL" "$APP_DIR"
fi

log "Configuration (.env)"
if [ ! -f "$APP_DIR/.env" ]; then
  PW_PAPA="$(openssl rand -base64 24 | tr -d '/+=' | cut -c1-20)"
  PW_LUCAS="$(openssl rand -base64 24 | tr -d '/+=' | cut -c1-20)"
  cat > "$APP_DIR/.env" <<EOF
PORT=$PORT
HOST=0.0.0.0
CORS_ORIGIN=http://localhost:5173
AUTH_MODE=dev
SESSION_SECRET=$(openssl rand -hex 24)
DEV_PAPA_PASSWORD=$PW_PAPA
DEV_LUCAS_PASSWORD=$PW_LUCAS
DEV_AUTOLOGIN=0
DATA_DIR=./data
STORAGE_ROOT=$NAS_MNT
STORAGE_LABEL=NAS D-Link DNS-320
STORAGE_IS_NAS=1
AUTO_INDEX=0
MEDIA_TTL_HOURS=168
EOF
  chmod 600 "$APP_DIR/.env"
  echo "--- mots de passe generes ---"
  echo "Papa  : $PW_PAPA"
  echo "Lucas : $PW_LUCAS"
  echo "-----------------------------"
else
  echo ".env deja present, conserve."
fi

log "Installation et build"
cd "$APP_DIR"
npm ci --no-audit --no-fund
npm run build

log "Droits"
chown -R nexus:nexus "$APP_DIR"

log "Service systemd"
cat > /etc/systemd/system/nexus.service <<EOF
[Unit]
Description=Nexus - cloud personnel
After=network-online.target $NAS_MNT.mount
Wants=network-online.target

[Service]
Type=simple
User=nexus
WorkingDirectory=$APP_DIR
ExecStart=$(command -v node) $APP_DIR/apps/api/dist/index.js
Restart=always
RestartSec=5
NoNewPrivileges=true

[Install]
WantedBy=multi-user.target
EOF
systemctl daemon-reload
systemctl enable --now nexus.service
sleep 2
systemctl --no-pager --lines=5 status nexus.service || true

log "Tunnel Cloudflare (URL publique)"
if ! command -v cloudflared >/dev/null 2>&1; then
  curl -fsSL -o /tmp/cloudflared.deb \
    https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-linux-amd64.deb
  dpkg -i /tmp/cloudflared.deb >/dev/null
fi
cat > /etc/systemd/system/nexus-tunnel.service <<EOF
[Unit]
Description=Nexus - tunnel public
After=network-online.target nexus.service
Wants=network-online.target

[Service]
Type=simple
ExecStart=$(command -v cloudflared) tunnel --url http://127.0.0.1:$PORT --no-autoupdate --loglevel info
Restart=always
RestartSec=5

[Install]
WantedBy=multi-user.target
EOF
systemctl daemon-reload
systemctl enable --now nexus-tunnel.service
sleep 8
URL="$(journalctl -u nexus-tunnel.service --no-pager | grep -oE 'https://[a-z0-9-]+\.trycloudflare\.com' | tail -1 || true)"

log "Termine"
echo "Local : http://$(hostname -I | awk '{print $1}'):$PORT"
echo "Public: ${URL:-voir  journalctl -u nexus-tunnel -f}"
echo ""
echo "Note : l'URL trycloudflare change a chaque redemarrage du tunnel."
echo "Pour une URL fixe, utiliser un tunnel nomme Cloudflare (domaine) ou ngrok."
