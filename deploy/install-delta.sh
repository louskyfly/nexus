#!/usr/bin/env bash
# Nexus - installation sur la VM Debian 12 ARM64 de la Freebox Delta
#
# Usage (via SSH, avec sudo) :
#   sudo bash install-delta.sh
#
# Le script est idempotent : on peut le relancer pour mettre a jour le code
# sans ecraser le .env ni les identifiants du NAS.
#
# Prerequis : le fichier /etc/nexus-nas-credentials doit exister (root, chmod 600)
# avec le compte "famille" du NAS :
#   username=famille
#   password=********

set -euo pipefail

REPO_URL="${REPO_URL:-https://github.com/louskyfly/nexus.git}"
APP_DIR="${APP_DIR:-/opt/nexus}"
NAS_HOST="${NAS_HOST:-192.168.1.103}"
NAS_SHARE="${NAS_SHARE:-//192.168.1.103/Volume_1}"
NAS_MNT="${NAS_MNT:-/mnt/nas}"
NAS_CREDS="${NAS_CREDS:-/etc/nexus-nas-credentials}"
NODE_MAJOR="${NODE_MAJOR:-22}"
NODE_HEAP_BUILD="${NODE_HEAP_BUILD:-512}"
NODE_HEAP_RUN="${NODE_HEAP_RUN:-384}"
PORT="${PORT:-8787}"
SERVICE_USER="${SERVICE_USER:-nexus}"
TUNNEL_TOKEN_FILE="${TUNNEL_TOKEN_FILE:-/etc/nexus-tunnel-token}"
TUNNEL_WRAPPER="${TUNNEL_WRAPPER:-/usr/local/bin/nexus-tunnel.sh}"

say()  { printf '\n\033[1;36m== %s\033[0m\n' "$*"; }
warn() { printf '\033[1;33m!! %s\033[0m\n' "$*"; }
die()  { printf '\n\033[1;31mSTOP : %s\033[0m\n' "$*" >&2; exit 1; }

# ------------------------------------------------------------------ verifications
[ "$(id -u)" -eq 0 ] || die "Lance le script avec sudo : sudo bash install-delta.sh"

if [ ! -f "$NAS_CREDS" ]; then
  cat <<EOF

STOP : le fichier des identifiants du NAS est absent : $NAS_CREDS

Il doit etre cree une seule fois, a la main, en root sur la VM (le mot de passe
du compte famille ne doit jamais etre ecrit ailleurs que dans ce fichier) :

  sudo install -m 600 -o root -g root /dev/null $NAS_CREDS
  sudo nano $NAS_CREDS

Contenu attendu (format CIFS, deux lignes) :

  username=famille
  password=LE_MOT_DE_PASSE

Puis relance : sudo bash install-delta.sh

EOF
  exit 1
fi

# Le fichier doit rester prive : on remet les droits sans afficher son contenu.
chown root:root "$NAS_CREDS"
chmod 600 "$NAS_CREDS"
if ! grep -q '^username=' "$NAS_CREDS" || ! grep -q '^password=' "$NAS_CREDS"; then
  die "$NAS_CREDS doit contenir les lignes username=... et password=... (verifie le format, sans afficher le mot de passe)."
fi

ARCH="$(uname -m)"
case "$ARCH" in
  aarch64|arm64) CF_ARCH="arm64" ;;
  x86_64|amd64)  CF_ARCH="amd64" ;;
  *) die "Architecture non geree : $ARCH" ;;
esac

# ------------------------------------------------------------------ paquets
say "Paquets systeme"
export DEBIAN_FRONTEND=noninteractive
apt-get update -qq
apt-get install -y -qq git curl ca-certificates cifs-utils openssl >/dev/null

# ------------------------------------------------------------------ Node.js
say "Node.js $NODE_MAJOR (ARM64)"
need_node=1
if command -v node >/dev/null 2>&1; then
  cur="$(node -p 'process.versions.node.split(".")[0]' 2>/dev/null || echo 0)"
  [ "$cur" -ge "$NODE_MAJOR" ] && need_node=0
fi
if [ "$need_node" -eq 1 ]; then
  curl -fsSL "https://deb.nodesource.com/setup_${NODE_MAJOR}.x" | bash - >/dev/null
  apt-get install -y -qq nodejs >/dev/null
fi
node -v
NODE_BIN="$(command -v node)"

# ------------------------------------------------------------------ utilisateur du service
say "Utilisateur $SERVICE_USER"
id "$SERVICE_USER" >/dev/null 2>&1 || useradd -m -s /bin/bash "$SERVICE_USER"
UID_N="$(id -u "$SERVICE_USER")"
GID_N="$(id -g "$SERVICE_USER")"

# ------------------------------------------------------------------ montage du NAS (SMB1 + compte famille)
say "Montage du NAS ($NAS_SHARE -> $NAS_MNT)"
mkdir -p "$NAS_MNT"

# On retire proprement tout ancien montage (invite ou autre) de ce point de montage.
if mountpoint -q "$NAS_MNT"; then
  umount "$NAS_MNT" 2>/dev/null || umount -l "$NAS_MNT" 2>/dev/null || warn "Impossible de demonter $NAS_MNT pour l'instant."
fi

if [ -f /etc/fstab ]; then
  cp -a /etc/fstab "/etc/fstab.nexus.bak.$(date +%Y%m%d%H%M%S)" 2>/dev/null || true
  awk -v mnt="$NAS_MNT" -v share="$NAS_SHARE" '
    /^[[:space:]]*#/ { print; next }
    NF < 2 { print; next }
    ($2 == mnt) || ($1 == share) { next }
    { print }
  ' /etc/fstab > /etc/fstab.nexus.tmp
  mv /etc/fstab.nexus.tmp /etc/fstab
fi

echo "$NAS_SHARE $NAS_MNT cifs vers=1.0,credentials=$NAS_CREDS,uid=$UID_N,gid=$GID_N,iocharset=utf8,file_mode=0664,dir_mode=0775,noperm,nofail,_netdev 0 0" >> /etc/fstab
systemctl daemon-reload 2>/dev/null || true

if mount "$NAS_MNT"; then
  say "NAS monte"
  ls "$NAS_MNT" 2>/dev/null | head -5 || true
else
  warn "Montage du NAS impossible pour l'instant : le service demarrera quand meme, l'espace sera affiche hors ligne."
fi

# ------------------------------------------------------------------ code source
say "Code source"
if [ -d "$APP_DIR/.git" ]; then
  git -C "$APP_DIR" pull --ff-only
else
  tmp="$(mktemp -d)"
  git clone --depth 1 "$REPO_URL" "$tmp/nexus"
  mkdir -p "$APP_DIR"
  cp -a "$tmp/nexus/." "$APP_DIR/"
  rm -rf "$tmp"
fi

# ------------------------------------------------------------------ configuration (.env)
say "Configuration"
if [ ! -f "$APP_DIR/.env" ]; then
  gen_pw() { openssl rand -base64 48 | tr -d '/+=\n' | cut -c1-24; }
  PW_PAPA="$(gen_pw)"
  PW_LUCAS="$(gen_pw)"
  SESSION_SECRET="$(openssl rand -hex 32)"
  (
    umask 077
    cat > "$APP_DIR/.env" <<EOF
PORT=$PORT
HOST=0.0.0.0
AUTH_MODE=prod
SESSION_SECRET=$SESSION_SECRET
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
  )
  unset PW_PAPA PW_LUCAS SESSION_SECRET
  echo "Fichier .env cree (mode production, mots de passe forts, non affiches)."
  echo "Pour les lire sur la VM :  sudo cat $APP_DIR/.env"
else
  echo ".env deja present : conserve tel quel."
fi
chmod 600 "$APP_DIR/.env"

# ------------------------------------------------------------------ build (memoire limitee)
say "Installation des dependances et build (memoire limitee a ${NODE_HEAP_BUILD} Mo)"
export NODE_OPTIONS="--max-old-space-size=${NODE_HEAP_BUILD}"
export npm_config_fund=false
export npm_config_audit=false
cd "$APP_DIR"
if [ ! -d node_modules ] || [ package-lock.json -nt node_modules/.package-lock.json ]; then
  npm ci --no-audit --no-fund --prefer-offline
else
  echo "node_modules deja a jour."
fi
npm run build

# ------------------------------------------------------------------ droits
say "Droits"
chown -R "$SERVICE_USER:$SERVICE_USER" "$APP_DIR"

# ------------------------------------------------------------------ service nexus
say "Service systemd nexus"
cat > /etc/systemd/system/nexus.service <<EOF
[Unit]
Description=Nexus - cloud personnel
After=network-online.target remote-fs.target
Wants=network-online.target

[Service]
Type=simple
User=$SERVICE_USER
Group=$SERVICE_USER
WorkingDirectory=$APP_DIR
Environment=NODE_ENV=production
Environment=NODE_OPTIONS=--max-old-space-size=${NODE_HEAP_RUN}
ExecStart=$NODE_BIN $APP_DIR/apps/api/dist/index.js
Restart=always
RestartSec=5
NoNewPrivileges=true
StandardOutput=journal
StandardError=journal
SyslogIdentifier=nexus

[Install]
WantedBy=multi-user.target
EOF

# ------------------------------------------------------------------ cloudflared (ARM64)
say "cloudflared ($CF_ARCH)"
if ! command -v cloudflared >/dev/null 2>&1; then
  curl -fsSL -o /tmp/cloudflared.deb \
    "https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-linux-${CF_ARCH}.deb"
  dpkg -i /tmp/cloudflared.deb >/dev/null || apt-get -f install -y -qq >/dev/null
  rm -f /tmp/cloudflared.deb
fi
cloudflared --version
CF_BIN="$(command -v cloudflared)"

# ------------------------------------------------------------------ tunnel : script de lancement
# Par defaut : tunnel rapide trycloudflare (URL temporaire).
# Bascule vers un tunnel nomme SANS reinstaller : deposer le jeton dans
# $TUNNEL_TOKEN_FILE (chmod 600) puis systemctl restart nexus-tunnel.
say "Script de lancement du tunnel"
cat > "$TUNNEL_WRAPPER" <<EOF
#!/usr/bin/env bash
set -euo pipefail
PORT="\${PORT:-$PORT}"
TOKEN_FILE="\${TUNNEL_TOKEN_FILE:-$TUNNEL_TOKEN_FILE}"
if [ -s "\$TOKEN_FILE" ]; then
  exec $CF_BIN tunnel --no-autoupdate run --token "\$(cat "\$TOKEN_FILE")"
fi
exec $CF_BIN tunnel --no-autoupdate --url "http://127.0.0.1:\${PORT}"
EOF
chmod 755 "$TUNNEL_WRAPPER"

say "Service systemd nexus-tunnel"
cat > /etc/systemd/system/nexus-tunnel.service <<EOF
[Unit]
Description=Nexus - tunnel Cloudflare
After=network-online.target nexus.service
Wants=network-online.target

[Service]
Type=simple
ExecStart=$TUNNEL_WRAPPER
Restart=always
RestartSec=5
StandardOutput=journal
StandardError=journal
SyslogIdentifier=nexus-tunnel

[Install]
WantedBy=multi-user.target
EOF

systemctl daemon-reload
systemctl enable nexus.service nexus-tunnel.service >/dev/null 2>&1 || true
systemctl restart nexus.service
systemctl restart nexus-tunnel.service

# ------------------------------------------------------------------ attente de l'URL publique
URL=""
if [ -s "$TUNNEL_TOKEN_FILE" ]; then
  TUNNEL_MODE="tunnel nomme (jeton present)"
else
  TUNNEL_MODE="tunnel rapide trycloudflare"
  for _ in $(seq 1 25); do
    URL="$(journalctl -u nexus-tunnel.service --no-pager -o cat 2>/dev/null | grep -oE 'https://[a-z0-9-]+\.trycloudflare\.com' | tail -1 || true)"
    [ -n "$URL" ] && break
    sleep 1
  done
fi

sleep 2

# ------------------------------------------------------------------ bilan
LOCAL_IP="$(hostname -I 2>/dev/null | awk '{print $1}')"
NEXUS_STATE="$(systemctl is-active nexus.service 2>/dev/null || true)"
TUNNEL_STATE="$(systemctl is-active nexus-tunnel.service 2>/dev/null || true)"

say "Termine"
echo "Adresse locale  : http://${LOCAL_IP:-<ip-vm>}:$PORT"
if [ -n "$URL" ]; then
  echo "URL publique    : $URL"
elif [ -s "$TUNNEL_TOKEN_FILE" ]; then
  echo "URL publique    : definie dans Cloudflare Zero Trust ($TUNNEL_MODE)"
else
  echo "URL publique    : pas encore disponible (voir : journalctl -u nexus-tunnel -n 20 --no-pager)"
fi
echo "Tunnel          : $TUNNEL_MODE"
echo "Service nexus   : $NEXUS_STATE"
echo "Service tunnel  : $TUNNEL_STATE"
echo "Comptes         : mots de passe dans $APP_DIR/.env (chmod 600) -> sudo cat $APP_DIR/.env"
echo "NAS             : identifiants dans $NAS_CREDS (jamais affiches)"
echo ""
echo "Dernieres lignes des services :"
journalctl -u nexus.service -n 4 --no-pager -o cat 2>/dev/null || true
journalctl -u nexus-tunnel.service -n 4 --no-pager -o cat 2>/dev/null || true
