# Nexus sur la VM de la Freebox Delta

Ce guide explique comment installer Nexus sur la VM Debian de la Freebox Delta et y accéder depuis Internet, sans ouvrir de port sur la Freebox et sans que ton PC soit allumé.

La VM reste allumée en permanence. Elle monte le NAS D-Link DNS-320 (192.168.1.103) et fait tourner Nexus + le tunnel Cloudflare.

---

## 1. Ce qu'il faut avant de commencer

- La VM Debian 12 **ARM64** créée dans Freebox OS (2 processeurs, ~1 Go de RAM, 28 Go de disque).
- L'utilisateur **freebox** avec `sudo` et ta clé SSH (pas de mot de passe root).
- Le compte NAS **famille** (lecture/écriture) — l'accès invité du NAS est fermé depuis le 21/12/2026.
- Le mot de passe du compte famille **ne doit jamais** être écrit dans le dépôt, un script, un journal ou le chat.

---

## 2. Créer le fichier des identifiants du NAS (une seule fois, sur la VM)

Dans la console de la VM (ou en SSH), avec `sudo` :

```bash
sudo install -m 600 -o root -g root /dev/null /etc/nexus-nas-credentials
sudo nano /etc/nexus-nas-credentials
```

Contenu attendu (format CIFS, deux lignes) :

```
username=famille
password=LE_MOT_DE_PASSE
```

Enregistre, quitte. Le fichier doit rester en `root:root` et `chmod 600`.

Si ce fichier est absent, le script s'arrête avec un message clair et ne montre aucun mot de passe.

---

## 3. Lancer l'installation

Depuis ton PC, en SSH (ou depuis la VM elle-même) :

```bash
ssh freebox@192.168.1.72 'sudo bash -s' < deploy/install-delta.sh
```

Ou, si tu préfères copier le script sur la VM :

```bash
scp deploy/install-delta.sh freebox@192.168.1.72:/tmp/
ssh freebox@192.168.1.72 'sudo bash /tmp/install-delta.sh'
```

Le script peut être relancé autant de fois que tu veux (mise à jour du code) : il **ne remplace pas** le `.env` ni `/etc/nexus-nas-credentials`.

### Ce que fait le script

- installe les paquets utiles (`git`, `curl`, `cifs-utils`, `openssl`) et **Node.js 22** (ARM64) ;
- crée l'utilisateur système `nexus` qui fait tourner le service ;
- monte le NAS sur `/mnt/nas` en **CIFS `vers=1.0`** avec le compte `famille` (fichier d'identifiants, pas de mot de passe en ligne de commande), `nofail`, `_netdev`, et remplace proprement tout ancien montage invité dans `/etc/fstab` ;
- récupère le code depuis GitHub dans `/opt/nexus` ;
- crée `/opt/nexus/.env` en **mode production** (`AUTH_MODE=prod`, `DEV_AUTOLOGIN=0`) avec des mots de passe forts pour les comptes `papa` et `lucas` — écrit uniquement dans ce fichier, en `chmod 600`, jamais affichés ;
- installe les dépendances et construit l'application avec la mémoire limitée (`NODE_OPTIONS=--max-old-space-size=512`) ;
- installe **cloudflared ARM64** (`cloudflared-linux-arm64.deb`) ;
- crée les services systemd **`nexus`** et **`nexus-tunnel`** (démarrage automatique, redémarrage en cas de crash) ;
- affiche à la fin : l'adresse locale, l'URL publique et l'état des services — sans aucun mot de passe.

---

## 4. Où lire les mots de passe

Ils ne sont affichés ni par le script, ni dans les journaux. Pour les lire sur la VM :

```bash
sudo cat /opt/nexus/.env
```

Les lignes utiles sont `DEV_PAPA_PASSWORD` et `DEV_LUCAS_PASSWORD`.

Remarque : Nexus fonctionne aujourd'hui avec **un seul espace** (« Nexus »), donc la connexion se fait avec le compte `papa`. Le compte `lucas` existe dans le `.env` pour plus tard.

---

## 5. Premier test : l'URL trycloudflare

À la fin du script, une adresse `https://quelque-chose.trycloudflare.com` est affichée. Elle marche tout de suite, sans domaine ni compte Cloudflare.

Elle est **temporaire** : elle change à chaque redémarrage du tunnel. Pour retrouver la valeur courante :

```bash
journalctl -u nexus-tunnel -n 30 --no-pager | grep trycloudflare
```

---

## 6. Passer à une URL fixe avec Cloudflare Access (code par e-mail), sans réinstaller

Le tunnel nommé et la protection par code e-mail se configurent dans Cloudflare Zero Trust. Rien à réinstaller sur la VM : il suffit de déposer un jeton et de redémarrer le tunnel.

### a. Créer le tunnel nommé

1. Va sur **dash.cloudflare.com** → **Zero Trust** → **Networks** → **Tunnels** → **Create a tunnel**.
2. Choisis **Cloudflared**, donne-lui un nom (par exemple `nexus`).
3. Cloudflare affiche une commande avec un **jeton** (`--token eyJ...`). Copie uniquement la valeur du jeton.

### b. Déposer le jeton sur la VM

```bash
sudo sh -c 'cat > /etc/nexus-tunnel-token'   # colle le jeton, puis Entree, puis Ctrl+D
sudo chmod 600 /etc/nexus-tunnel-token
sudo systemctl restart nexus-tunnel
```

Le script de lancement (`/usr/local/bin/nexus-tunnel.sh`) détecte ce fichier et utilise automatiquement le tunnel nommé à la place de trycloudflare.

### c. Déclarer le site

Dans le tunnel, onglet **Public Hostname** → **Add a public hostname** :

- **Subdomain** : `nexus` (ou ce que tu veux)
- **Domain** : ton domaine
- **Service** : `http://127.0.0.1:8787`

Cloudflare crée le nom DNS et le certificat automatiquement.

### d. Protéger par un code envoyé par e-mail

1. **Zero Trust** → **Access** → **Applications** → **Add an application** → **Self-hosted**.
2. Application domain : le nom choisi à l'étape c (ex. `nexus.mondomaine.fr`).
3. Policy : **Allow** → **Include** → **Emails** → ton adresse e-mail.
4. Dans les réglages de l'application (ou dans **Settings → Authentication → Login methods**), active **One-time PIN** : Cloudflare envoie un code à 6 chiffres par e-mail, à saisir pour entrer.

Résultat : URL fixe, HTTPS, et personne ne rentre sans le code reçu par e-mail — même sans le mot de passe Nexus.

---

## 7. Commandes utiles

```bash
# état des services
systemctl status nexus nexus-tunnel

# journaux (courts)
journalctl -u nexus -n 20 --no-pager
journalctl -u nexus-tunnel -n 20 --no-pager

# redémarrer
sudo systemctl restart nexus nexus-tunnel

# mettre à jour le code
sudo bash /tmp/install-delta.sh
```

---

## 8. Sécurité — ce qui est en place

- Aucun mot de passe dans le code, le dépôt, les journaux ou la sortie du script.
- `/etc/nexus-nas-credentials` : `root:root`, `chmod 600`.
- `/opt/nexus/.env` : `chmod 600`, lisible seulement par root.
- `/etc/nexus-tunnel-token` : `chmod 600`.
- `AUTH_MODE=prod` et `DEV_AUTOLOGIN=0` : pas de connexion automatique, pas de mot de passe par défaut.
- Aucun port ouvert sur la Freebox : le tunnel est sortant.
