# Déploiement sur la VM de la Freebox Delta

La Delta sait faire tourner des VM Debian : c'est le seul appareil chez toi qui reste allumé 24/7, sur le même réseau que le NAS. Nexus y tourne sans dépendre de ton PC.

## 1. Créer la VM (Freebox OS)

1. `mafreebox.freebox.fr` → **Paramètres** → **VMs** → **Ajouter une VM**
2. Image : **Debian** (celle proposée par Free)
3. Ressources : **2 vCPU, 2 Go de RAM, 8 Go de disque** suffisent
4. Une fois démarrée, ouvre la **console** de la VM (mot de passe root affiché par Freebox OS)

## 2. Lancer l'installation

Dans la console de la VM, en root :

```bash
apt-get update && apt-get install -y curl
curl -fsSL https://raw.githubusercontent.com/louskyfly/nexus/main/deploy/install-delta.sh -o /tmp/install.sh
bash /tmp/install.sh
```

Le script :

- installe Node 20, `cifs-utils`, `cloudflared` ;
- monte le NAS sur `/mnt/nas` (`vers=1.0,guest`, entrée `fstab` avec `nofail`) ;
- clone le dépôt dans `/opt/nexus`, génère un `.env` avec des mots de passe aléatoires ;
- construit l'app, crée les services `nexus` et `nexus-tunnel` (redémarrage automatique).

À la fin, il affiche l'IP locale et l'URL publique.

## 3. Variables utiles

| Variable | Défaut |
|---|---|
| `NAS_SHARE` | `//192.168.1.103/Volume_1` |
| `NAS_MNT` | `/mnt/nas` |
| `APP_DIR` | `/opt/nexus` |
| `PORT` | `8787` |

Exemple pour pointer uniquement sur un dossier :

```bash
NAS_SHARE='//192.168.1.103/Volume_1/Mes Documents 10-12-2026' bash /tmp/install.sh
```

## 4. URL fixe

Le tunnel `trycloudflare` change d'adresse à chaque redémarrage. Pour une URL stable :

- **Cloudflare Tunnel nommé** (domaine requis) : `cloudflared tunnel create nexus`, puis
  `cloudflared tunnel route dns nexus nexus.mondomaine.fr` et un service `cloudflared tunnel run nexus` ;
- **ngrok** : domaine statique gratuit par compte, `ngrok http 8787 --domain=xxxx.ngrok-free.app`.

Une fois l'URL fixe, `AUTH_MODE=dev` + mots de passe du `.env` protègent l'accès ; les passkeys Touch ID deviennent aussi possibles.

## 5. Mise à jour

```bash
cd /opt/nexus && git pull && npm ci && npm run build && systemctl restart nexus
```

## 6. Dépannage

```bash
systemctl status nexus nexus-tunnel
journalctl -u nexus -f
ls /mnt/nas          # le NAS est-il monté ?
mount -a             # remonter si besoin
```
