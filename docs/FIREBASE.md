# Firebase Authentication — branchement

Le navigateur se connecte à Firebase, obtient un jeton, et l'échange **une fois** contre une session Nexus de 7 jours. Le jeton Firebase n'est jamais stocké dans l'URL et ne sert pas aux médias.

## 1. Créer le projet

1. console.firebase.google.com → Ajouter un projet.
2. Authentication → Commencer → **E-mail/Mot de passe** → Activer.
3. Users → Ajouter deux utilisateurs (Papa et Lucas), avec des mots de passe longs.

## 2. Configurer le serveur

Dans `.env` :

```env
AUTH_MODE=firebase
FIREBASE_PROJECT_ID=ton-projet
FIREBASE_PAPA_EMAIL=adresse-papa@exemple.fr
FIREBASE_LUCAS_EMAIL=adresse-lucas@exemple.fr
```

La correspondance e-mail → espace évite d'écrire un script de custom claims. Si tu préfères les claims, mets `space: "papa"` ou `spaces: ["papa"]` sur le compte : le serveur les lit en priorité.

> Un utilisateur dont l'e-mail n'est pas reconnu et qui n'a pas de claim est refusé, même avec un mot de passe Firebase valide.

## 3. Configurer l'interface

Récupère la configuration Web (Paramètres du projet → Tes applications → Web) et ajoute au `.env` :

```env
VITE_FIREBASE_API_KEY=...
VITE_FIREBASE_AUTH_DOMAIN=ton-projet.firebaseapp.com
VITE_FIREBASE_PROJECT_ID=ton-projet
VITE_FIREBASE_APP_ID=1:...
```

Puis :

```bash
npm run build
```

Sans ces variables, l'écran de connexion reste en mode local (Papa/Lucas + mot de passe). Avec, il affiche e-mail + mot de passe et l'espace vient du compte.

## 4. Héberger l'interface sur Firebase Hosting

L'interface est statique ; l'API reste sur la passerelle, derrière le tunnel.

```env
VITE_API_BASE=https://gw.ton-domaine.fr
CORS_ORIGIN=https://ton-projet.web.app
```

```bash
npm run build
npx firebase-tools deploy --only hosting
```

`firebase.json` est déjà configuré (dossier `apps/web/dist`, réécriture SPA).

## 5. Custom claims (optionnel)

Si tu veux gérer les espaces sans variables d'e-mail, avec le SDK Admin :

```js
import { initializeApp, cert } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';

initializeApp({ credential: cert('./service-account.json') });
await getAuth().setCustomUserClaims(uid, { space: 'papa', name: 'Papa' });
```

L'utilisateur doit se reconnecter pour obtenir un jeton avec le claim.

## 6. Vérifier

```bash
curl http://127.0.0.1:8787/api/health
# authMode doit valoir "firebase"
```

Puis, dans le navigateur : connexion Firebase, `/api/me` doit renvoyer l'espace attendu. Si tu obtiens `401`, vérifie `FIREBASE_PROJECT_ID` côté serveur et que l'e-mail est bien mappé.

## Sécurité

- Les clés Web Firebase sont publiques par nature ; les règles de sécurité et les claims font l'autorisation.
- Aucune clé de service n'est nécessaire côté navigateur.
- Le serveur vérifie la signature, l'émission, l'audience et l'expiration du jeton Firebase.
- La session Nexus est signée avec `SESSION_SECRET`, à changer avant toute exposition.
