# NEXUS — Audit technique & architecture

**Étape 1 — document à valider avant tout développement**
9 décembre 2026

---

## 0. Verdict en trois phrases

1. Le projet est faisable, mais **pas avec Firebase seul** : il faut une passerelle permanente à la maison, qui ouvre un tunnel **sortant** vers Internet. Aucun service cloud ne peut « entrer » dans ton LAN tout seul.
2. Cette passerelle peut être une **VM Debian sur ta Freebox Delta** : 0 € de matériel, la box est déjà allumée 24/7. Un Raspberry Pi est le plan B si la VM n'est pas exploitable chez toi.
3. Ton DNS-320 est le **point faible majeur** du projet : firmware 1.00, matériel End-of-Life, et une RCE non authentifiée connue (CVE-2019-16057) qui touche **jusqu'à la dernière version 2.05b10**. Il doit rester hors Internet, être mis à jour, isolé, et sauvegardé. L'application ne sera jamais une sauvegarde.

---

## 1. Ce que ton matériel sait réellement faire

### 1.1 D-Link DNS-320 révision B1

| Élément | Réalité vérifiée | Confiance |
|---|---|---|
| SoC | Marvell 88F6281, 800 MHz, ARMv5 (Kirkwood) | Élevée (fiche D-Link, wiki matériel) |
| RAM / flash | 128 Mo / 128 Mo | Élevée |
| Baies | 2 × SATA, RAID 0/1/JBOD | Élevée |
| Système | Linux 2.6.31, firmware propriétaire, aucun dépôt, aucun Docker | Élevée |
| Partages | CIFS/SMB (SMB1), NFS, AFP, WebDAV, FTP over SSL/TLS, UPnP AV | Élevée (fiche rev B + manuel B1 v1.00) |
| SMB2/SMB3 | Non supporté (Samba ancien) | **À confirmer par test** |
| Disques > 2 To | Supportés seulement à partir du firmware 2.01 | Élevée (D-Link) |
| Dernier firmware | 2.05b10 (2016) | Élevée |
| Statut | End-of-Life, plus de correctifs | Élevée |

**Conséquences directes :**

- En firmware 1.00, la limite pratique est **2 To par disque**. Si tu as des disques plus gros, ils ne sont probablement pas exploités en totalité.
- Le SMB1 est un protocole obsolète, lent et vulnérable. On ne l'utilisera **que sur le LAN**, entre la passerelle et le NAS, jamais exposé.
- Le NAS n'a ni Docker, ni TLS moderne, ni système de paquets : **il ne peut pas héberger la passerelle** ni un tunnel moderne de façon fiable. Les bricolages `fun_plug` existent mais ajoutent une surface d'attaque sur une machine qui contient déjà toutes tes données. Je les écarte.
- Le NAS n'a **pas d'API REST**. Toute opération passera par le système de fichiers monté (NFS/SMB) ou FTP.

### 1.2 Sécurité du DNS-320 — le point qui doit être dit

- **CVE-2019-16057** : injection de commandes dans `login_mgr.cgi`, **exécution de code root non authentifiée**, CVSS 9.8/10, exploitable à distance via l'interface web.
- La faille est documentée comme affectant **toutes les versions jusqu'à 2.05b10 incluse** — c'est-à-dire la dernière version disponible. D-Link a classé le produit End-of-Life ; il n'y aura pas de correctif.
- Des campagnes de ransomware ont ciblé des NAS D-Link exposés. Un NAS exposé sur Internet, même avec un mot de passe fort, est un risque de perte totale des données.

**Règles non négociables :**

1. Aucun port du NAS redirigé sur la Freebox.
2. DDNS, FTP, WebDAV, UPnP du NAS désactivés (on n'utilise que NFS ou SMB, en LAN).
3. Interface d'administration du NAS accessible uniquement depuis le LAN, idéalement depuis une seule machine.
4. Firmware mis à jour en 2.05b10 malgré tout (corrige d'autres failles, gère les disques > 2 To) — **sans illusion** : cela ne corrige pas la RCE.
5. Sauvegarde externe obligatoire (voir §8).

> Le NAS est un **stockage de fichiers**, pas un serveur de confiance. L'application ne lui déléguera aucune décision de sécurité.

### 1.3 Freebox Delta

| Capacité | Réalité | Confiance |
|---|---|---|
| Serveur WireGuard intégré | Oui, Freebox OS ≥ 4.5, Paramètres → Mode avancé → Serveur VPN | Élevée |
| Machines virtuelles | Oui : 1 à 2 vCPU par VM, 3 vCPU au total, RAM réglable jusqu'à ~2 Go, disque image sur le disque interne de la box | Élevée |
| Réseau des VM | La VM obtient une IP du LAN et peut monter les partages du NAS | Élevée (retours d'usage) |
| Redémarrage | Les VM reviennent à leur état précédent après reboot de la box | Moyenne — à vérifier sur ta version |
| IP publique | Free fournit une IPv4 publique (pas de CGNAT) | Élevée — à vérifier sur ton compte |

**Ce que ça change :** la passerelle peut tourner **sur la Freebox elle-même**, sans acheter de matériel et sans allumer ton PC. C'est l'option que je recommande en premier, avec un Raspberry Pi en plan B.

**Limites à accepter :** ~1 Go de RAM utilisable, CPU partagé, fonctionnalité VM non garantie par Free, mise à jour de la box susceptible de casser la VM, et redémarrage manuel possible après une coupure de courant. D'où l'intérêt de concevoir la passerelle comme un conteneur portable : on la déplace sur un Pi en 30 minutes si besoin.

### 1.4 Ce qui est faux dans l'architecture imaginée au départ

| Idée | Réalité |
|---|---|
| « Firebase peut lire le NAS » | Non. Firebase tourne chez Google, ton NAS est derrière la NAT de la Freebox. Aucune route entrante. |
| « WireGuard sur le téléphone suffit » | Non. Ça donne accès à **ton** téléphone, pas à Firebase. Et le NAS ne peut pas être client WireGuard. |
| « Le NAS peut faire tourner le tunnel » | Non de façon fiable : ARMv5, 128 Mo, kernel 2.6, pas de Docker, binaire `cloudflared` non fourni pour cette architecture. |
| « On met le NAS en DMZ » | Non. Avec une RCE root non corrigeable, c'est une mise à disposition de tes données. |
| « Firebase Storage remplace le NAS » | Non. Coût prohibitif et contraire à l'objectif. Firebase ne stockera que des métadonnées. |

---

## 2. Le point dur, expliqué simplement

Une connexion Internet domestique est asymétrique : la Freebox sait **sortir**, mais rien ne peut **entrer** sans qu'on ouvre une porte (redirection de port) ou qu'une machine à l'intérieur ouvre un tunnel vers l'extérieur.

Firebase (Cloud Functions) ne peut pas :

- ouvrir de connexion vers `192.168.0.x` ;
- monter un `tun`/WireGuard (pas de `NET_ADMIN`, pas de `/dev/net/tun` dans le sandbox) ;
- monter un partage SMB ou NFS.

**Donc :** il faut **une machine allumée en permanence à la maison** qui :

1. parle au NAS (NFS/SMB/FTP) ;
2. expose une API HTTP étroite vers l'extérieur via un tunnel **initié de l'intérieur** ;
3. vérifie elle-même les jetons Firebase.

Cette machine, c'est la **passerelle**. Ce n'est pas un PC : c'est une VM Debian de ~1 Go de RAM, ou un Raspberry Pi.

---

## 3. Les trois architectures d'accès possibles

Toutes supposent la même passerelle et le même NAS. Elles diffèrent par **la façon dont le navigateur et Firebase joignent la passerelle**.

### Option A — Tunnel Cloudflare (recommandée)

```
 iPad / Android / PC
        │ HTTPS
        ▼
 Firebase Hosting + Auth + Firestore + Functions   (UE)
        │ HTTPS + jeton de service
        ▼
 Cloudflare (edge)  ◄── tunnel sortant ──  Passerelle Debian
                                               │ NFSv3 / SMB1 / FTP(S)
                                               ▼
                                          DNS-320 (LAN, jamais exposé)
```

- **Aucun port ouvert** sur la Freebox, aucune IP publique à exposer.
- Cloudflare Tunnel est gratuit, `cloudflared` se reconnecte tout seul.
- Un nom de domaine est nécessaire (~10–15 €/an) ; le certificat TLS est géré.
- **Limite : 100 Mo par requête** (offre gratuite) → uploads découpés en morceaux de 8 Mo, reprise possible.
- **Attention :** Cloudflare termine le TLS (il voit le trafic en clair côté edge) et ses conditions d'utilisation encadrent la diffusion massive de vidéos. Pour un usage familial raisonnable, ça passe ; pour streamer 2 To de films, non.
- Firebase peut joindre la passerelle ; la passerelle peut vérifier les jetons Firebase.

**Pour :** zéro port ouvert, zéro IP exposée, simple, gratuit.
**Contre :** tiers dans le chemin, 100 Mo/requête, domaine payant, conditions d'utilisation.

### Option B — Port 443 + Caddy + DNS dynamique

```
 Internet ──► Freebox :443 ──► Passerelle (Caddy TLS + API)
                                     │
                                     ▼
                                  DNS-320
```

- Un seul port ouvert, uniquement vers la passerelle (jamais vers le NAS).
- Pas de tiers dans le flux, TLS de bout en bout jusqu'à chez toi, **aucune limite de taille**.
- DuckDNS gratuit, certificat Let's Encrypt automatique.
- **Expose ton IP publique** et un service à scanner. Il faut durcir : Caddy, rate-limit, pas de compte par défaut, mises à jour, fail2ban, sauvegardes.

**Pour :** performance, pas de limite, indépendance, gratuit.
**Contre :** un port ouvert, IP exposée, responsabilité de durcissement.

### Option C — VPN uniquement (Freebox WireGuard)

```
 iPad/PC + WireGuard ──► Freebox WireGuard ──► LAN ──► Passerelle ──► NAS
```

- **Zéro exposition** : le serveur WireGuard de la Freebox est déjà là.
- Le navigateur appelle la passerelle via un nom qui résout vers l'IP LAN, uniquement quand le VPN est actif.
- Firebase ne joint plus la passerelle : l'IA et l'index doivent alors tourner **sur la passerelle**, avec les clés API à la maison.
- **Chaque appareil doit activer le VPN** avant d'ouvrir l'app. C'est le prix de la confidentialité maximale.

**Pour :** aucune surface publique, aucun tiers, aucune limite de taille.
**Contre :** VPN obligatoire sur chaque appareil, pas de lien partageable, UX moins « Google Drive ».

### Comparaison

| Critère | A — Cloudflare | B — 443 | C — VPN |
|---|---|---|---|
| Port ouvert | Non | Oui (1) | Non |
| Tiers dans le flux | Oui | Non | Non |
| Domaine payant | Oui | Non (DuckDNS) | Oui (certificat) ou non |
| Limite upload | 100 Mo/req. | Aucune | Aucune |
| Accès sans VPN | Oui | Oui | Non |
| Confidentialité | Moyenne | Haute | Maximale |
| Difficulté | Faible | Moyenne | Faible |
| Recommandation | **Défaut** | Si vidéo/perf | Si paranoïa |

---

## 4. Architecture recommandée (détail)

### 4.1 Vue d'ensemble

```
┌──────────────────────────────────────────────────────────────────┐
│  CLIENTS                                                         │
│  React 19 + TypeScript + Vite + Tailwind (PWA responsive)        │
│  iPad / Android / desktop                                        │
└───────────────┬──────────────────────────────────────────────────┘
                │ HTTPS
┌───────────────▼──────────────────────────────────────────────────┐
│  FIREBASE (région UE)                                            │
│  Hosting      : interface statique, CDN                          │
│  Auth         : e-mail/mot de passe, MFA TOTP optionnelle        │
│  Firestore    : users, préférences, tags, favoris, historique,   │
│                 journal d'audit, configuration IA                │
│  Functions    : control plane (claims, quotas, proxy IA,         │
│                 orchestration de recherche, suggestions)         │
│  Secret Mgr   : clés API IA, jeton de service passerelle         │
└───────────────┬──────────────────────────────────────────────────┘
                │ HTTPS + Cloudflare Access service token
┌───────────────▼──────────────────────────────────────────────────┐
│  CLOUDFLARE (ou Caddy si option B)                               │
└───────────────┬──────────────────────────────────────────────────┘
                │ tunnel sortant (cloudflared), aucune porte ouverte
┌───────────────▼──────────────────────────────────────────────────┐
│  PASSERELLE — Debian 12 arm64 (VM Freebox Delta, ou Pi)          │
│                                                                  │
│  nexus-gateway (Node 22 + TS, Fastify)                           │
│   ├─ auth      : vérification Firebase ID token (JWKS/Admin)     │
│   ├─ spaces    : racine /mnt/nas/papa | /mnt/nas/lucas           │
│   ├─ files     : list, stat, mkdir, rename, move, delete, trash  │
│   ├─ transfer  : upload par morceaux, download signé, Range      │
│   ├─ index     : SQLite FTS5 + embeddings (sqlite-vec)           │
│   ├─ extract   : pdftotext, mammoth, sheetjs, Tesseract fra      │
│   └─ audit     : journal local + Firestore                       │
│                                                                  │
│  montage NAS : NFSv3 (préféré) → CIFS vers=1.0 → FTP(S)          │
│  cloudflared : tunnel sortant, redémarrage automatique           │
│  healthcheck : /health + alerte                                   │
└───────────────┬──────────────────────────────────────────────────┘
                │ LAN uniquement
┌───────────────▼──────────────────────────────────────────────────┐
│  DNS-320 (firmware 2.05b10, hors Internet)                       │
│  /Papa  /Lucas  (+ partages séparés, comptes distincts)          │
└──────────────────────────────────────────────────────────────────┘
```

### 4.2 Qui fait quoi

| Donnée | Où elle vit | Pourquoi |
|---|---|---|
| Fichiers originaux | **NAS** | Source de vérité, jamais copiée dans le cloud |
| Texte extrait / index FTS | **Passerelle** (SQLite) | Confidentialité, coût zéro, pas de copie cloud |
| Vecteurs d'embedding | **Passerelle** (sqlite-vec) | Même raison |
| Comptes, permissions | **Firebase Auth** | Standard, éprouvé |
| Tags, favoris, historique, préférences | **Firestore** | Petites données, synchronisées |
| Journal d'audit | **Firestore + log local** | Traçabilité |
| Cache de métadonnées | **Passerelle**, TTL court | Évite de présenter du périmé comme du frais |
| Clés API IA | **Secret Manager** (Functions) | Jamais côté client |
| Jeton de service | **Secret Manager + passerelle** | Authentification Functions → passerelle |

**Décision importante :** je ne duplique **pas** toute l'arborescence dans Firestore. Firestore ne stocke que ce qui est réellement « utilisateur » (tags, favoris, historique). Les listings viennent de la passerelle en temps réel. C'est plus simple, moins cher, et surtout ça évite l'écran qui affiche des fichiers supprimés ou un espace disque faux.

### 4.3 Flux principaux

**Navigation**
`UI → Functions (facultatif) → passerelle → NFS → NAS`, réponse avec `nasOnline`, `scannedAt`, `stale`.

**Upload**
1. `POST /uploads/init` (jeton Firebase) → la passerelle réserve un fichier temporaire et renvoie un `uploadId`.
2. Le client envoie des morceaux de 8 Mo (`PUT /uploads/:id/:n`), avec reprise sur coupure.
3. `POST /uploads/:id/complete` → vérification de taille + hash, déplacement atomique vers la destination, mise à jour de l'index, journal d'audit.

> Les fichiers ne transitent **jamais** par Firebase : pas de limite de 32 Mo des Functions, pas de coût d'egress.

**Téléchargement**
`GET /files/:id/content` avec un jeton signé courte durée (5 min), support `Range` pour les PDF et vidéos.

**Suppression**
Déplacement vers `.nexus-trash/<space>/<date>/` + entrée Firestore. Purge après 30 jours. Confirmation obligatoire dans l'UI.

**Recherche**
`UI → Functions → passerelle /search` : FTS5 + filtres (espace, type, date, tag) + éventuellement vecteurs. Résultats avec extrait, chemin, date, type, score.

**Assistant**
`UI → Functions /ai/ask` : Functions demande les extraits pertinents à la passerelle, ne transmet que les top-k chunks au fournisseur, renvoie une réponse avec citations (fichier + page). Aucun document entier sans action explicite « résumer ».

### 4.4 Modèle de données Firestore (esquisse)

```
users/{uid}                  { displayName, spaces: ["papa"], prefs, createdAt }
spaces/{spaceId}             { name, rootPath, ai: { allowExternal, provider }, lastScanAt }
spaces/{spaceId}/tags/{id}   { name, color, createdBy }
spaces/{spaceId}/refs/{id}   { path, favorite, tags[], lastOpenedAt, note }
spaces/{spaceId}/events/{id} { uid, action, path, result, at, ip? }
spaces/{spaceId}/suggestions/{id} { kind, path, proposal, status }
```

Règles Firestore (principe) :

```
match /spaces/{spaceId}/{document=**} {
  allow read: if request.auth != null && spaceId in request.auth.token.spaces;
  allow write: if false; // écritures via Functions uniquement
}
match /users/{uid} {
  allow read, write: if request.auth.uid == uid;
}
```

Les écritures de tags/favoris passent par une Function qui valide le chemin et l'espace. Aucun client ne peut écrire directement dans un espace.

---

## 5. Sécurité

### 5.1 Séparation Papa / Lucas — trois barrières

1. **Jeton Firebase** : claim `spaces: ["papa"]` ou `["lucas"]`. Un jeton Lucas ne contient jamais « papa ».
2. **Passerelle** : la racine est choisie à partir du claim, jamais d'un paramètre client. `GET /files?root=/mnt/nas/papa` est rejeté. Chemins canonicalisés (`realpath`), refus de `..`, des liens symboliques et des chemins absolus.
3. **NAS** : deux partages distincts, deux comptes distincts. La passerelle monte les deux, mais l'API ne répond que dans la racine autorisée. Défense en profondeur : même un bug de l'API ne donne pas accès à l'autre partage si les droits SMB/NFS sont corrects.

### 5.2 Contrôles

- Authentification obligatoire, mots de passe longs, MFA TOTP optionnelle (Identity Platform).
- Vérification du jeton à **chaque** requête, côté passerelle (pas seulement côté UI).
- Aucune clé API dans le client, aucune clé dans le dépôt.
- HTTPS partout, HSTS.
- Upload : taille max, type MIME vérifié par contenu (magic bytes), nom de fichier assaini, pas d'exécution.
- Aucun `shell` : opérations via bibliothèques ; les rares binaires (pdftotext, tesseract) sont appelés avec des tableaux d'arguments, jamais une chaîne concaténée.
- Rate limiting par utilisateur et par IP.
- Journal d'audit horodaté pour toute opération sensible (suppression, déplacement, téléchargement, appel IA).
- Secrets : Secret Manager côté Functions, variables systemd côté passerelle.
- Cloudflare Access (service token) sur les routes `/internal/*` ; le reste exige un jeton Firebase.
- NAS : NFS exporté uniquement vers l'IP de la passerelle ; SMB restreint ; admin LAN uniquement ; UPnP/DDNS/FTP/WebDAV désactivés.
- Alertes : budget Firebase, échec de connexion répété, NAS hors ligne.

### 5.3 Risques résiduels assumés

- La passerelle est joignable depuis Internet (options A et B). C'est un serveur durci, mais c'est une surface. Mitigation : surface minimale, mises à jour, rate limit, supervision.
- Le NAS reste vulnérable sur le LAN. Un appareil compromis du foyer peut l'attaquer. Mitigation : isolation réseau (switch/routeur dédié) si tu veux aller plus loin.
- Cloudflare voit le trafic (option A). Mitigation : option B ou C si ce n'est pas acceptable.
- Freebox = dépendance. Mitigation : passerelle portable, documentation de reconstruction, sauvegarde des données hors NAS.

---

## 6. Recherche et intelligence

### 6.1 Indexation

Pipeline sur la passerelle, en tâche de fond :

1. **Scan** périodique (toutes les 10 min) : comparaison `mtime` + `size`. Pas d'inotify fiable sur NFS/SMB → polling. Un scan complet nocturne, un scan léger à la demande.
2. **Extraction** :
   - PDF : `pdftotext` (texte natif) ;
   - PDF scanné : détection de l'absence de couche texte → OCR `ocrmypdf`/Tesseract `fra` ;
   - DOCX : `mammoth` ; XLSX/ODS/CSV : `sheetjs` ; PPTX : extraction XML ; TXT/MD/HTML/RTF : lecture directe ;
   - Images : Tesseract `fra` ;
   - Vidéo/audio : métadonnées `ffprobe`, pas de transcription en v1.
3. **Découpage** en chunks de ~1 000 tokens avec chevauchement, stockage du numéro de page.
4. **Index** : SQLite FTS5 (tokenizer Unicode, accents repliés, recherche par préfixe) + `sqlite-vec` pour les embeddings si activés.
5. **Hash** xxHash pour les doublons (d'abord par taille, puis hash des candidats seulement).

Formats non supportés en v1 : DOC binaire ancien, Pages/Keynote, archives ZIP (on indexe le nom, pas le contenu).

### 6.2 Recherche

- Requête naturelle découpée en termes + filtres.
- Résultats : nom, chemin, date, type, extrait surligné, accès direct.
- Recherche dans le contenu même si le nom ne correspond pas (l'exemple « facture EDF septembre » → `document_042.pdf`).
- Si le NAS est hors ligne : résultats issus de l'index avec bandeau « contenu non vérifié, NAS hors ligne ».

### 6.3 Assistant

- Fournisseur abstrait : Gemini, OpenAI, Mistral, OpenRouter, Ollama local (option).
- Modèle et clé configurables côté serveur ; changement sans redéploiement.
- **Consentement** : par espace (`ai.allowExternal`) et par fichier (`aiOptOut`). Sans consentement, l'assistant répond « index local uniquement, pas d'envoi externe ».
- Envoi **d'extraits** (top-k), jamais le document entier par défaut. L'action « résumer ce document » affiche le volume estimé et demande confirmation.
- Réponses avec citations obligatoires ; « je ne trouve pas » autorisé.
- Journal : fournisseur, modèle, tokens, ids de fichiers — **jamais le contenu**.

### 6.4 Classement intelligent

- Détection : type de document, dates, montants, émetteur (factures), langue.
- Suggestions stockées dans Firestore, jamais appliquées seules.
- L'UI montre un diff : « déplacer `facture_042.pdf` vers `Administratif/Factures/2025` » → Confirmer / Ignorer.
- Doublons : groupe par taille + hash, affichage côte à côte, choix manuel.
- Renommage proposé : `2025-09-EDF-facture.pdf`, jamais automatique.

---

## 7. Coûts

| Poste | Coût | Commentaire |
|---|---|---|
| Firebase Hosting / Auth / Firestore / Functions | **0 €** dans les quotas | Blaze requis pour Functions : carte bancaire obligatoire, alerte budget à 5 € |
| Cloudflare Tunnel + Access | **0 €** | Offre gratuite |
| Nom de domaine (option A) | **10–15 €/an** | Obligatoire pour un hostname Tunnel public |
| DuckDNS + Let's Encrypt (option B) | **0 €** | |
| Matériel passerelle | **0 €** (VM Delta) ou **70–90 €** (Pi 4/5) | |
| IA | **0 €** (palier gratuit) à **3–8 €/mois** | Selon fournisseur et usage |
| Sauvegarde USB | **60–100 €** une fois | Indispensable, hors budget app |
| Électricité | **2–5 €/an** | VM sur box déjà allumée |

**Récurrent réaliste : ~1 €/mois** (domaine amorti), plus l'IA si tu dépasses le gratuit.

**Risque financier Firebase :** les quotas gratuits sont larges pour 2 utilisateurs, mais une boucle de polling mal conçue peut consommer des lectures Firestore. Mitigation : cache, pas de temps réel sur les listings, alerte budget, plafond de quotas.

---

## 8. Limites et risques

| Risque | Gravité | Mitigation |
|---|---|---|
| **Perte de données** : NAS de 15 ans, RAID ≠ sauvegarde | Critique | Sauvegarde 3-2-1 : disque USB rotatif + copie froide. À faire avant tout le reste. |
| **RCE NAS** (CVE-2019-16057), EOL | Critique | Jamais exposé, firmware 2.05b10, admin LAN, isolation, plan de remplacement |
| Panne Freebox / VM | Élevé | Passerelle conteneurisée, doc de reconstruction, Pi en secours |
| Coupure Internet / IP qui change | Moyen | État explicite dans l'UI, reconnexion auto, healthcheck |
| Upload interrompu | Moyen | Morceaux de 8 Mo + reprise |
| Conflits d'écriture | Moyen | Verrou par chemin + `expectedRevision` (mtime+size), 409 explicite |
| Cloudflare 100 Mo / CGU | Moyen | Chunking ; option B pour les gros fichiers |
| Coût Firebase | Faible | Alertes, quotas, cache |
| Qualité OCR | Faible | Statut « non indexé » affiché, pas de faux résultats |
| Débit NAS (SMB1, CPU faible) | Faible | Pas de transcodage, patience, index en tâche de fond |
| Freebox VM non fiable | Moyen | Tests avant engagement, Pi prêt |
| IA qui hallucine | Moyen | Citations obligatoires, aucune action automatique |

### Ce que je ne promets pas

- Un client de synchronisation type Dropbox (dossier local miroir) : c'est un autre produit.
- Le streaming vidéo avec transcodage : le NAS ne peut pas.
- Une disponibilité 24/7 garantie : elle dépend de ta box, de ton Internet et du NAS.
- Le partage de liens vers des tiers en v1 : surface de sécurité supplémentaire, plus tard.
- Des versions de fichiers : le NAS n'a pas de snapshots. On aura la corbeille + le journal.

---

## 9. Plan de développement

| Étape | Contenu | Durée indicative |
|---|---|---|
| **0. Spike** | Tests réels : NFS/SMB/FTP depuis un PC, débits, arborescence ; création VM Debian sur Delta ; montage du NAS ; accès depuis la 4G | ½ – 1 jour |
| **1. Socle** | Projet Firebase, Auth, claims Papa/Lucas, règles Firestore, Hosting, secrets | 1 jour |
| **2. Passerelle** | API fichiers, sandbox de chemins, upload par morceaux, corbeille, audit, healthcheck, tunnel | 3–4 jours |
| **3. Interface** | Design system, accueil, explorateur, aperçu, tags, favoris, responsive | 4–6 jours |
| **4. Intelligence** | Indexation, OCR, recherche, assistant, suggestions | 4–6 jours |
| **5. Durcissement** | Tests permissions, coupures, conflits, charge, documentation, sauvegarde | 2–3 jours |

**Total : ~3 à 4 semaines à temps partiel.**

Chaque étape est un palier vérifiable. Aucune donnée fictive : tant que le NAS n'est pas joignable, l'app affiche « NAS non configuré / hors ligne », pas de faux fichiers.

---

## 10. Ce qu'il me faut de toi pour lancer l'étape 0

1. **Firmware réel** du NAS (confirmer 1.00) et si tu acceptes de passer en 2.05b10.
2. **Disques** : nombre, capacité, mode RAID, espace libre ; nom des partages et arborescence approximative.
3. **Freebox** : version de Freebox OS, présence d'un disque interne dans la Delta, RAM, débit montant.
4. **Domaine** : en possèdes-tu un ? Sinon, on part sur DuckDNS (option B) ou on en achète un (option A).
5. **Firebase** : projet déjà créé ? Compte Google, facturation activable ?
6. **IA** : fournisseur souhaité et clé disponible (ou on commence sans IA).
7. **Emplacement du code** sur ton PC (ex. `C:\Users\sanch\Projets\nexus`).

---

## 11. Décisions à valider

1. **Architecture d'accès** : A (Cloudflare), B (port 443), C (VPN seul).
2. **Hôte de la passerelle** : VM Freebox Delta ou Raspberry Pi.
3. **Sauvegarde** : disque USB rotatif, cloud froid, ou à planifier.

Tant que ces trois points ne sont pas tranchés, je ne code rien : ce serait construire sur une hypothèse fausse.

---

*Document généré après vérification des documentations D-Link, Free et Cloudflare. Les points marqués « à confirmer » le sont parce qu'ils dépendent de ta configuration exacte et ne peuvent pas être affirmés sans test sur ta machine.*
