# Déploiement sur la Freebox Delta (VM) — mode d'emploi

Objectif : faire tourner la passerelle 24/7 sans PC allumé, sans exposer le NAS.

## 1. Prérequis

- Freebox Delta avec Freebox OS récent (VM disponibles : 1 à 2 vCPU, ~1 à 2 Go de RAM).
- Un disque interne dans la Delta (les images de VM y sont stockées).
- Le NAS sur le même LAN, avec un partage Papa et un partage Lucas.
- Le NAS **non exposé** sur Internet.

## 2. Créer la VM

1. Freebox OS → Machines virtuelles → Créer.
2. Image Debian 12 arm64 (ISO ou image disque).
3. 1 à 2 vCPU, 1 Go de RAM minimum, disque 8 Go.
4. Réseau : la VM doit obtenir une IP du LAN (elle doit pouvoir joindre le NAS).
5. Installer Debian, créer un utilisateur, activer SSH.

> Les VM reviennent à leur état précédent après un redémarrage de la box. Vérifier ce comportement sur ta version de Freebox OS. Après une coupure de courant, la VM peut rester éteinte : c'est le principal risque de cette option.

## 3. Monter le NAS

```bash
sudo apt update
sudo apt install -y nfs-common cifs-utils curl
sudo mkdir -p /mnt/nas/papa /mnt/nas/lucas
```

NFSv3 :

```bash
sudo mount -t nfs -o vers=3,nolock,soft,timeo=100 192.168.1.50:/Papa  /mnt/nas/papa
sudo mount -t nfs -o vers=3,nolock,soft,timeo=100 192.168.1.50:/Lucas /mnt/nas/lucas
```

SMB1 si NFS absent :

```bash
sudo mount -t cifs //192.168.1.50/Papa /mnt/nas/papa \
  -o vers=1.0,username=UTILISATEUR,password=MOT_DE_PASSE,uid=1000,gid=1000
```

Rendre les montages persistants dans `/etc/fstab`, avec `_netdev` et `nofail`.

Tester :

```bash
ls -la /mnt/nas/papa
df -h /mnt/nas/papa
```

## 4. Installer Nexus

```bash
sudo apt install -y git
git clone <ton-depot> /opt/nexus
cd /opt/nexus
npm install
npm run build
```

Créer `/opt/nexus/.env` :

```env
PORT=8787
HOST=127.0.0.1
AUTH_MODE=dev
SESSION_SECRET=<longue-chaine-aleatoire>
DEV_PAPA_PASSWORD=<mot-de-passe-fort>
DEV_LUCAS_PASSWORD=<mot-de-passe-fort>
DEV_AUTOLOGIN=0
PAPA_ROOT=/mnt/nas/papa
LUCAS_ROOT=/mnt/nas/lucas
STORAGE_LABEL=NAS
STORAGE_IS_NAS=1
AUTO_INDEX=1
```

## 5. Service systemd

`/etc/systemd/system/nexus.service` :

```ini
[Unit]
Description=Nexus gateway
After=network-online.target remote-fs.target
Wants=network-online.target

[Service]
Type=simple
User=nexus
WorkingDirectory=/opt/nexus
ExecStart=/usr/bin/node apps/api/dist/index.js
Restart=always
RestartSec=5
Environment=NODE_ENV=production

[Install]
WantedBy=multi-user.target
```

```bash
sudo systemctl daemon-reload
sudo systemctl enable --now nexus
sudo systemctl status nexus
```

## 6. Accès distant

### Option A — Cloudflare Tunnel (aucun port ouvert)

Prérequis : un domaine dont les DNS sont chez Cloudflare.

```bash
# sur la passerelle
curl -L https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-linux-arm64 -o /usr/local/bin/cloudflared
chmod +x /usr/local/bin/cloudflared

cloudflared tunnel login
cloudflared tunnel create nexus
cloudflared tunnel route dns nexus gw.ton-domaine.fr
```

`/etc/cloudflared/config.yml` :

```yaml
tunnel: nexus
credentials-file: /root/.cloudflared/<UUID>.json
ingress:
  - hostname: gw.ton-domaine.fr
    service: http://127.0.0.1:8787
  - service: http_status:404
```

```bash
cloudflared service install
systemctl enable --now cloudflared
curl https://gw.ton-domaine.fr/api/health
```

Limite : 100 Mo par requête sur l'offre gratuite. Les imports sont déjà découpés en morceaux de 4 Mo, donc ce n'est pas bloquant.

### Option B — Port 443 + Caddy

```bash
apt install -y caddy
```

`/etc/caddy/Caddyfile` :

```
gw.ton-domaine.fr {
  reverse_proxy 127.0.0.1:8787
  encode zstd gzip
  header {
    Strict-Transport-Security "max-age=31536000; includeSubDomains"
    X-Content-Type-Options nosniff
  }
}
```

Ouvrir uniquement le port 443 vers la VM dans Freebox OS. **Jamais vers le NAS.**

### Interface et API séparées

Si l'interface est sur Firebase Hosting :

```env
AUTH_MODE=firebase
CORS_ORIGIN=https://ton-projet.web.app
```

```env
# côté build web
VITE_API_BASE=https://gw.ton-domaine.fr
```

Voir `docs/FIREBASE.md`.

## 7. Vérifications

```bash
curl http://127.0.0.1:8787/api/health
```

Puis, depuis un autre appareil du LAN :

```bash
curl http://IP_DE_LA_VM:8787/api/health
```

Si le NAS est débranché, l'interface doit afficher « hors ligne » et refuser les écritures proprement.

## 8. Sauvegarde

L'application n'est pas une sauvegarde. Avant de l'utiliser au quotidien :

- RAID1 sur le NAS si les deux baies sont occupées ;
- disque USB externe en rotation, ou copie froide régulière ;
- test de restauration une fois par an.

