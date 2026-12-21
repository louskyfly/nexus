import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

// Charge le .env à la racine du dépôt sans dépendance externe.
const envFile = fileURLToPath(new URL('../../../.env', import.meta.url));
if (fs.existsSync(envFile)) {
  for (const line of fs.readFileSync(envFile, 'utf8').split(/\r?\n/)) {
    const match = /^\s*([A-Za-z0-9_]+)\s*=\s*(.*)\s*$/.exec(line);
    if (!match) continue;
    let value = match[2].trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    if (process.env[match[1]] === undefined) process.env[match[1]] = value;
  }
}

const env = process.env;
const repoRoot = fileURLToPath(new URL('../../..', import.meta.url));
const resolveFromRepo = (value: string) => (path.isAbsolute(value) ? value : path.resolve(repoRoot, value));

export type SpaceId = 'papa' | 'lucas';
// Espace unique par defaut : seul l'espace principal (id 'papa') est expose.
// SINGLE_SPACE=0 reactive les deux espaces Papa / Lucas.
const singleSpace = env.SINGLE_SPACE !== '0';
export const spaceIds: SpaceId[] = singleSpace ? ['papa'] : ['papa', 'lucas'];

const dataDir = resolveFromRepo(env.DATA_DIR ?? './data');
const storageRoot = resolveFromRepo(env.STORAGE_ROOT ?? './storage');
const mainName = (env.SPACE_NAME || 'Nexus').trim() || 'Nexus';

export const config = {
  port: Number(env.PORT ?? 8787),
  host: env.HOST ?? '0.0.0.0',
  dataDir,
  storageRoot,
  uploadsDir: path.join(dataDir, 'uploads'),
  spaces: {
    papa: {
      name: mainName,
      root: env.PAPA_ROOT
        ? resolveFromRepo(env.PAPA_ROOT)
        : singleSpace
          ? storageRoot
          : path.join(storageRoot, 'papa'),
    },
    lucas: {
      name: 'Lucas',
      root: env.LUCAS_ROOT
        ? resolveFromRepo(env.LUCAS_ROOT)
        : path.join(storageRoot, 'lucas'),
    },
  } as Record<SpaceId, { name: string; root: string }>,
  authMode: (env.AUTH_MODE === 'firebase' ? 'firebase' : env.AUTH_MODE === 'prod' ? 'prod' : 'dev') as
    | 'dev'
    | 'prod'
    | 'firebase',
  sessionSecret: env.SESSION_SECRET || 'dev-secret-change-me',
  passwords: {
    papa: env.DEV_PAPA_PASSWORD || 'papa',
    lucas: env.DEV_LUCAS_PASSWORD || 'lucas',
  } as Record<SpaceId, string>,
  firebaseProjectId: env.FIREBASE_PROJECT_ID || '',
  firebaseEmails: {
    papa: (env.FIREBASE_PAPA_EMAIL || '').trim().toLowerCase(),
    lucas: (env.FIREBASE_LUCAS_EMAIL || '').trim().toLowerCase(),
  },
  corsOrigin: env.CORS_ORIGIN || 'http://localhost:5173',
  autoIndex: env.AUTO_INDEX === '1',
  devAutologin: env.DEV_AUTOLOGIN === '1' && env.AUTH_MODE !== 'firebase' && env.AUTH_MODE !== 'prod',
  mediaTtlHours: Number(env.MEDIA_TTL_HOURS ?? 24),
  storageLabel: env.STORAGE_LABEL || 'Stockage local',
  storageIsNas: env.STORAGE_IS_NAS === '1',
};

for (const dir of [config.dataDir, config.uploadsDir]) {
  fs.mkdirSync(dir, { recursive: true });
}
for (const id of spaceIds) {
  try {
    fs.mkdirSync(config.spaces[id].root, { recursive: true });
  } catch {
    // Un chemin NAS absent ne doit pas empêcher le serveur de démarrer :
    // l'espace sera simplement signalé hors ligne.
  }
}

export const isSpace = (value: unknown): value is SpaceId => typeof value === 'string' && spaceIds.includes(value as SpaceId);
export const rootFor = (space: SpaceId) => config.spaces[space].root;
export const nameFor = (space: SpaceId) => config.spaces[space].name;
