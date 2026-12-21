# Déploiement de Nexus

La documentation à jour pour la VM de la Freebox Delta (Debian 12 ARM64) est ici :

➡️ **[README-delta.md](README-delta.md)**

En résumé :

- prérequis : `/etc/nexus-nas-credentials` (compte NAS `famille`, root, chmod 600) ;
- installation : `sudo bash deploy/install-delta.sh` ;
- mots de passe des comptes Nexus : dans `/opt/nexus/.env` sur la VM (jamais affichés) ;
- accès distant : tunnel Cloudflare (trycloudflare au départ, puis tunnel nommé + code par e-mail).
