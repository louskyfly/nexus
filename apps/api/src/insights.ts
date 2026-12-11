import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { rootFor, type SpaceId } from './config.js';
import {
  allDocMeta,
  allDocs,
  getStoredHash,
  ignoredSuggestions,
  ignoreSuggestion,
  migratePath,
  normalizeSearchTerm,
  setFileTags,
  storeHash,
  tagsFor,
} from './db.js';
import { inside, move, rename, resolvePath } from './files.js';
import { HttpError } from './http-error.js';

export type FolderSize = { bytes: number; files: number; folders: number; truncated: boolean };

const sizeCache = new Map<string, { at: number; value: FolderSize }>();

export async function folderSize(space: SpaceId, rel: string): Promise<FolderSize> {
  const root = rootFor(space);
  const key = `${root}|${rel}`;
  const cached = sizeCache.get(key);
  if (cached && Date.now() - cached.at < 60_000) return cached.value;

  const { abs } = await resolvePath(root, rel, { mustExist: true });
  const stat = await fsp.stat(abs);
  if (!stat.isDirectory()) {
    const value = { bytes: stat.size, files: 1, folders: 0, truncated: false };
    sizeCache.set(key, { at: Date.now(), value });
    return value;
  }

  let bytes = 0;
  let files = 0;
  let folders = 0;
  let truncated = false;

  async function visit(dir: string, depth: number) {
    if (depth > 24 || files > 50_000) {
      truncated = true;
      return;
    }
    let entries;
    try {
      entries = await fsp.readdir(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (entry.name.startsWith('.nexus-') || entry.name === '$RECYCLE.BIN') continue;
      const child = path.join(dir, entry.name);
      try {
        const childStat = await fsp.stat(child);
        if (childStat.isDirectory()) {
          folders += 1;
          await visit(child, depth + 1);
        } else {
          files += 1;
          bytes += childStat.size;
        }
      } catch {
        // ignore
      }
      if (files > 50_000) {
        truncated = true;
        return;
      }
    }
  }

  await visit(abs, 0);
  const value = { bytes, files, folders, truncated };
  sizeCache.set(key, { at: Date.now(), value });
  return value;
}

async function hashFile(abs: string): Promise<string> {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(abs)) hash.update(chunk as Buffer);
  return hash.digest('hex');
}

export type DuplicateItem = { path: string; name: string; size: number; mtime: number };
export type DuplicateGroup = { hash: string; size: number; items: DuplicateItem[] };

export async function findDuplicates(space: SpaceId): Promise<DuplicateGroup[]> {
  const root = rootFor(space);
  const docs = allDocMeta(space).filter((doc) => doc.size > 0 && doc.size <= 200 * 1024 * 1024);
  const bySize = new Map<number, typeof docs>();
  for (const doc of docs) {
    const list = bySize.get(doc.size) ?? [];
    list.push(doc);
    bySize.set(doc.size, list);
  }

  const groups: DuplicateGroup[] = [];
  for (const [size, list] of bySize) {
    if (list.length < 2) continue;
    const byHash = new Map<string, DuplicateItem[]>();

    for (const doc of list) {
      let abs: string;
      try {
        abs = (await resolvePath(root, doc.path, { mustExist: true })).abs;
      } catch {
        continue;
      }
      let hash = getStoredHash(space, doc.path, doc.size, doc.mtime);
      if (!hash) {
        try {
          hash = await hashFile(abs);
          storeHash(space, doc.path, doc.size, doc.mtime, hash);
        } catch {
          continue;
        }
      }
      const items = byHash.get(hash) ?? [];
      items.push({ path: doc.path, name: doc.name, size: doc.size, mtime: doc.mtime });
      byHash.set(hash, items);
    }

    for (const [hash, items] of byHash) {
      if (items.length > 1) groups.push({ hash, size, items });
    }
  }

  return groups.sort((a, b) => b.size - a.size).slice(0, 60);
}

export type SuggestionKind = 'move' | 'rename' | 'tag';

export type Suggestion = {
  id: string;
  kind: SuggestionKind;
  path: string;
  name: string;
  size: number;
  target?: string;
  tag?: string;
  reason: string;
  confidence: number;
};

const RULES: {
  re: RegExp;
  needs?: RegExp;
  nameOnly?: boolean;
  folder: string;
  tag: string;
  label: string;
  yearly?: boolean;
}[] = [
  {
    re: /facture|invoice|quittance/,
    needs: /montant|total|tva|euros|paiement|prelevement|echeance/,
    folder: 'Administratif/Factures',
    tag: 'Facture',
    label: 'une facture',
    yearly: true,
  },
  {
    re: /assurance|mutuelle/,
    needs: /contrat|garantie|cotisation|prime|sinistre/,
    folder: 'Administratif/Assurances',
    tag: 'Assurance',
    label: "un document d'assurance",
  },
  {
    re: /impot|imposition|taxe fonciere|taxe d.habitation/,
    needs: /revenu|foyer|avis|montant|paiement/,
    folder: 'Administratif/Impots',
    tag: 'Impôts',
    label: 'un document fiscal',
    yearly: true,
  },
  {
    re: /ordonnance|radiologie|pharmacie|analyse de sang/,
    folder: 'Sante',
    tag: 'Santé',
    label: 'un document de santé',
  },
  {
    re: /\bcours\b|exercice|devoir|controle|lecon|revision/,
    nameOnly: true,
    folder: 'Cours',
    tag: 'Cours',
    label: 'un document de cours',
  },
  {
    re: /curriculum vitae|lettre de motivation|\bcv\b/,
    nameOnly: true,
    folder: 'Personnel',
    tag: 'Personnel',
    label: 'un document personnel',
  },
];

const MEDIA_EXT = new Set(['jpg', 'jpeg', 'png', 'heic', 'gif', 'webp', 'mp4', 'mov', 'm4v', 'avi', 'mkv']);

function fingerprint(...parts: string[]): string {
  return createHash('sha1').update(parts.join('|')).digest('hex').slice(0, 18);
}

function normalize(value: string): string {
  return normalizeSearchTerm(value).replace(/[^a-z0-9]+/g, ' ');
}

function detectYear(name: string, body: string, mtime: number): number {
  const haystack = `${name} ${body.slice(0, 4000)}`;
  const match = /\b(20\d{2})\b/.exec(haystack);
  if (match) return Number(match[1]);
  return new Date(mtime).getFullYear();
}

function detectDate(name: string, body: string, mtime: number): string | null {
  const haystack = `${name} ${body.slice(0, 4000)}`;
  let match = /\b(20\d{2})-(\d{2})-(\d{2})\b/.exec(haystack);
  if (match) return `${match[1]}-${match[2]}-${match[3]}`;
  match = /\b(\d{1,2})[/.-](\d{1,2})[/.-](20\d{2})\b/.exec(haystack);
  if (match) {
    const day = match[1].padStart(2, '0');
    const month = match[2].padStart(2, '0');
    return `${match[3]}-${month}-${day}`;
  }
  return null;
}

export async function suggestions(space: SpaceId, includeIgnored = false): Promise<Suggestion[]> {
  const root = rootFor(space);
  const docs = allDocs(space);
  const ignored = includeIgnored ? new Set<string>() : ignoredSuggestions(space);
  const out: Suggestion[] = [];

  for (const doc of docs) {
    const haystack = normalize(`${doc.name} ${doc.body.slice(0, 20000)}`);
    const nameHay = normalize(doc.name);
    let matched = false;

    for (const rule of RULES) {
      const inName = rule.re.test(nameHay);
      // Les notes Markdown/TXT ne sont pas des factures : on ne les classe que sur le nom.
      const textual = doc.ext === 'md' || doc.ext === 'markdown' || doc.ext === 'txt';
      const inBody =
        !rule.nameOnly &&
        !textual &&
        rule.re.test(haystack) &&
        (!rule.needs || rule.needs.test(haystack));
      if (!inName && !inBody) continue;
      matched = true;

      const year = detectYear(doc.name, doc.body, doc.mtime);
      const target = rule.yearly ? `${rule.folder}/${year}` : rule.folder;
      const alreadyThere = doc.path.toLowerCase().startsWith(`${target.toLowerCase()}/`);
      const inFolder = doc.path.toLowerCase().startsWith(`${rule.folder.split('/')[0].toLowerCase()}/`);

      if (!alreadyThere && !inFolder) {
        const confidence = rule.re.test(normalize(doc.name)) ? 0.86 : 0.62;
        const moveId = fingerprint('move', doc.path, target);
        if (!ignored.has(moveId)) {
          out.push({
            id: moveId,
            kind: 'move',
            path: doc.path,
            name: doc.name,
            size: doc.size,
            target,
            reason: `Contenu reconnu comme ${rule.label}${rule.yearly ? ` (${year})` : ''}.`,
            confidence,
          });
        }
      }

      const tags = new Set(tagsFor(space, doc.path).map((tag) => tag.name.toLowerCase()));
      if (!tags.has(rule.tag.toLowerCase())) {
        const tagId = fingerprint('tag', doc.path, rule.tag);
        if (!ignored.has(tagId)) {
          out.push({
            id: tagId,
            kind: 'tag',
            path: doc.path,
            name: doc.name,
            size: doc.size,
            tag: rule.tag,
            reason: `Ajouter le tag « ${rule.tag} » pour le retrouver plus vite.`,
            confidence: 0.7,
          });
        }
      }

      if (rule.yearly) {
        const date = detectDate(doc.name, doc.body, doc.mtime);
        const generic = /^(document|scan|img|dsc|photo|sans[ -]?titre|nouveau|fichier)/i.test(doc.name);
        const hasDate = /\b20\d{2}[-_.]\d{2}\b/.test(doc.name);
        if (date && generic && !hasDate) {
          const ext = doc.ext ? `.${doc.ext}` : '';
          const newName = `${date} - ${doc.name.replace(/\.[^.]+$/, '')}${ext}`.slice(0, 180);
          const renameId = fingerprint('rename', doc.path, newName);
          if (!ignored.has(renameId)) {
            out.push({
              id: renameId,
              kind: 'rename',
              path: doc.path,
              name: doc.name,
              size: doc.size,
              target: newName,
              reason: `Nom générique : préfixer par la date détectée (${date}).`,
              confidence: 0.74,
            });
          }
        }
      }

      break;
    }

    if (!matched && !doc.path.includes('/') && MEDIA_EXT.has(doc.ext.toLowerCase())) {
      const folder = ['jpg', 'jpeg', 'png', 'heic', 'gif', 'webp'].includes(doc.ext.toLowerCase())
        ? 'Medias/Photos'
        : 'Medias/Videos';
      const id = fingerprint('move', doc.path, folder);
      if (!ignored.has(id)) {
        out.push({
          id,
          kind: 'move',
          path: doc.path,
          name: doc.name,
          size: doc.size,
          target: folder,
          reason: 'Média à la racine : le ranger dans un dossier dédié.',
          confidence: 0.45,
        });
      }
    }

    if (!matched && !doc.path.includes('/') && doc.mtime < Date.now() - 2 * 365 * 24 * 3600_000) {
      const year = new Date(doc.mtime).getFullYear();
      const target = `Archives/${year}`;
      const id = fingerprint('move', doc.path, target);
      if (!ignored.has(id)) {
        out.push({
          id,
          kind: 'move',
          path: doc.path,
          name: doc.name,
          size: doc.size,
          target,
          reason: `Fichier ancien (${year}) encore à la racine.`,
          confidence: 0.42,
        });
      }
    }
  }

  return out.sort((a, b) => b.confidence - a.confidence).slice(0, 80);
}

export async function applySuggestion(space: SpaceId, id: string) {
  const list = await suggestions(space, true);
  const suggestion = list.find((item) => item.id === id);
  if (!suggestion) throw new HttpError(404, 'Suggestion introuvable ou déjà appliquée.');

  const root = rootFor(space);

  if (suggestion.kind === 'move' && suggestion.target) {
    const folderAbs = path.resolve(root, suggestion.target.split('/').join(path.sep));
    if (!inside(root, folderAbs)) throw new HttpError(403, 'Destination hors de l’espace.');
    await fsp.mkdir(folderAbs, { recursive: true });
    const to = await move(root, suggestion.path, suggestion.target);
    migratePath(space, suggestion.path, to);
    return { kind: 'move' as const, path: to };
  }

  if (suggestion.kind === 'rename' && suggestion.target) {
    const to = await rename(root, suggestion.path, suggestion.target);
    migratePath(space, suggestion.path, to);
    return { kind: 'rename' as const, path: to };
  }

  if (suggestion.kind === 'tag' && suggestion.tag) {
    const existing = tagsFor(space, suggestion.path).map((tag) => tag.name);
    setFileTags(space, suggestion.path, [...existing, suggestion.tag]);
    return { kind: 'tag' as const, path: suggestion.path };
  }

  throw new HttpError(400, 'Suggestion invalide.');
}

export { ignoreSuggestion };
