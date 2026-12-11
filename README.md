# Nexus — cloud personnel

Interface web pour accéder à ses fichiers à distance, avec deux espaces séparés (Papa / Lucas), un explorateur réel, une recherche dans le contenu, un classement assisté et un assistant documentaire.

**État : fonctionnel de bout en bout.** Les fichiers sont lus et écrits sur un dossier réel, ou sur un partage NAS monté par le système. Rien n'est simulé : sans source, l'interface l'affiche hors ligne.

---

## Fonctionnalités

### Fichiers
- Navigation, fil d'Ariane, grille/liste, tri nom/date/taille/type.
- Import par morceaux de 4 Mo avec reprise, téléchargement, aperçu images/PDF/texte.
- Création de dossier, renommage, déplacement, corbeille `.nexus-trash`.
- Taille des dossiers à la demande, métadonnées, favoris, tags, historique.

### Recherche
- Index SQLite FTS5 sur le nom et le contenu.
- Formats : TXT, MD, CSV, JSON, HTML, RTF, DOCX, PDF.
- OCR optionnel des images et PDF scannés (Tesseract).
- Extraits surlignés, filtres par espace.

### Organisation
- Suggestions de rangement calculées depuis le nom et le contenu : factures, assurances, impôts, santé, cours, médias, archives.
- Suggestions de tags et de renommage (date détectée).
- Doublons par empreinte SHA-256.
- **Aucune action automatique** : chaque proposition doit être appliquée ou ignorée.

### Assistant
- Recherche documentaire réelle avec citations.
- Sans fournisseur IA : répond avec les extraits trouvés, sans inventer.
- Avec fournisseur (Gemini, OpenAI, OpenRouter, Mistral, Ollama) : synthèse à partir d'extraits uniquement, consentement explicite par espace, clé côté serveur.
- Jamais de document entier envoyé par défaut.

### Sécurité
- Jeton vérifié à chaque requête, expiration 7 jours.
- Racine imposée par le jeton, refus des `..`, chemins absolus et liens symboliques sortants.
- Médias par clé signée, upload borné, rate limiting connexion et IA.
- Journal des opérations sensibles, sans contenu de fichier.
- Firebase Auth optionnel (e-mail/mot de passe), échange de jeton une fois.

---

## Démarrage

```bash
npm install
cp .env.example .env     # Windows : copy .env.example .env
npm run build
npm start                # http://localhost:8787
```

Développement :

```bash
npm run dev              # API :8787 + Vite :5173
```

Comptes de développement (à changer) :

| Espace | Mot de passe |
|---|---|
| Papa | `papa` |
| Lucas | `lucas` |

---

## Brancher le NAS

La passerelle lit un système de fichiers monté par l'OS, ce qui la rend portable (VM Debian, Raspberry Pi, Windows pour les tests).

NFSv3 :

```bash
sudo apt install nfs-common
sudo mount -t nfs -o vers=3,nolock,soft,timeo=100 192.168.1.50:/Papa  /mnt/nas/papa
sudo mount -t nfs -o vers=3,nolock,soft,timeo=100 192.168.1.50:/Lucas /mnt/nas/lucas
```

SMB1 si NFS absent :

```bash
sudo apt install cifs-utils
sudo mount -t cifs //192.168.1.50/Papa /mnt/nas/papa -o vers=1.0,username=...,password=...,uid=1000
```

`.env` :

```env
PAPA_ROOT=/mnt/nas/papa
LUCAS_ROOT=/mnt/nas/lucas
STORAGE_LABEL=NAS
STORAGE_IS_NAS=1
```

Windows (test) : `PAPA_ROOT=\\192.168.1.50\Papa`.

> Le NAS reste hors Internet. Aucun port du NAS n'est redirigé.

---

## OCR

```bash
sudo apt install -y tesseract-ocr tesseract-ocr-fra poppler-utils
```

Redémarrer la passerelle : le statut OCR passe à « images + PDF ». Sans ces binaires, l'indexation continue sans OCR et l'interface l'indique.

---

## Assistant IA

`.env` :

```env
AI_PROVIDER=gemini          # ou openai, openrouter, mistral, ollama
AI_MODEL=gemini-2.0-flash
AI_API_KEY=...
# AI_BASE_URL=              # endpoint compatible OpenAI
```

L'envoi externe reste **désactivé par défaut**. Il s'active dans Réglages, par espace. Seuls des extraits (6 documents, ~1 000 caractères chacun) sont transmis, avec citations obligatoires. En cas d'échec du fournisseur, l'assistant retombe sur les extraits locaux.

---

## Firebase

Voir `docs/FIREBASE.md`. En résumé :

```env
AUTH_MODE=firebase
FIREBASE_PROJECT_ID=...
FIREBASE_PAPA_EMAIL=...
FIREBASE_LUCAS_EMAIL=...
VITE_FIREBASE_API_KEY=...
VITE_FIREBASE_AUTH_DOMAIN=...
VITE_FIREBASE_PROJECT_ID=...
VITE_FIREBASE_APP_ID=...
```

Sans ces variables, la connexion locale reste active.

---

## Déploiement

- `docs/DEPLOIEMENT.md` : VM Freebox Delta, montages, systemd, Cloudflare Tunnel, Caddy.
- `firebase.json` : hébergement de l'interface sur Firebase Hosting.
- `docs/00-audit-architecture.md` : audit complet, coûts, limites, risques.

---

## Vérifications

```bash
node scripts/smoke.mjs      # auth, listing, upload, indexation, recherche, download
node scripts/security.mjs   # 401/400/403, traversée de chemins, isolation des espaces
node scripts/features.mjs   # suggestions, doublons, taille, IA locale, audit, purge
```

---

## Architecture

```
Navigateur (React, Firebase Hosting possible)
   │ HTTPS
Passerelle Fastify (API, SQLite FTS5, OCR, index)
   │ système de fichiers monté (NFS / SMB)
NAS
```

Les fichiers restent sur le NAS. L'index de texte reste sur la passerelle. Firebase ne reçoit que les comptes, permissions, tags, favoris, historique et journal.

## Structure

```
apps/api        passerelle (Fastify, TypeScript, node:sqlite)
apps/web        interface (React 19, TypeScript, Vite)
scripts         tests de fumée, sécurité, fonctionnalités
docs            audit, Firebase, déploiement
storage         racines locales de test (ignorées par git)
data            base SQLite et transferts (ignorés par git)
```
