import fsp from 'node:fs/promises';
import fs from 'node:fs';
import path from 'node:path';
import { HttpError } from './http-error.js';

const SKIP = new Set([
  '.nexus-trash',
  '.nexus-tmp',
  '$RECYCLE.BIN',
  'System Volume Information',
  '@eaDir',
  '#recycle',
  '.DS_Store',
  'Thumbs.db',
]);

const norm = (value: string) => (process.platform === 'win32' ? value.toLowerCase() : value);

export function inside(root: string, abs: string): boolean {
  const rel = path.relative(norm(root), norm(abs));
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
}

export function splitRel(relRaw: string): string {
  const rel = String(relRaw ?? '')
    .replace(/\\/g, '/')
    .replace(/^\/+|\/+$/g, '');
  if (rel.includes('\0')) throw new HttpError(400, 'Chemin invalide.');
  if (rel.split('/').some((part) => part === '..' || part === '.')) {
    throw new HttpError(400, 'Chemin invalide.');
  }
  return rel;
}

export async function resolvePath(
  root: string,
  relRaw: string,
  options: { mustExist?: boolean } = {},
): Promise<{ abs: string; rel: string }> {
  const rel = splitRel(relRaw);
  const abs = path.resolve(root, rel.split('/').join(path.sep));
  if (!inside(root, abs)) throw new HttpError(403, "Chemin hors de l'espace.");

  try {
    const realRoot = await fsp.realpath(root);
    const real = await fsp.realpath(abs);
    if (!inside(realRoot, real)) throw new HttpError(403, 'Lien symbolique hors de l’espace.');
  } catch (error) {
    if (error instanceof HttpError) throw error;
    const code = (error as NodeJS.ErrnoException).code;
    if (code !== 'ENOENT') throw error;
    if (options.mustExist) throw new HttpError(404, 'Fichier introuvable.');
  }

  if (options.mustExist) {
    try {
      await fsp.access(abs);
    } catch {
      throw new HttpError(404, 'Fichier introuvable.');
    }
  }

  return { abs, rel };
}

export type FileInfo = {
  name: string;
  path: string;
  isDir: boolean;
  size: number | null;
  mtime: number;
  ext: string;
};

export async function toFileInfo(abs: string, rel: string): Promise<FileInfo> {
  const stat = await fsp.stat(abs);
  const isDir = stat.isDirectory();
  return {
    name: path.basename(abs) || rel,
    path: rel,
    isDir,
    size: isDir ? null : stat.size,
    mtime: Math.round(stat.mtimeMs),
    ext: isDir ? '' : path.extname(abs).slice(1).toLowerCase(),
  };
}

export async function listDir(root: string, rel: string): Promise<FileInfo[]> {
  const { abs } = await resolvePath(root, rel, { mustExist: true });
  const dir = await fsp.opendir(abs);
  const out: FileInfo[] = [];

  for await (const entry of dir) {
    if (entry.name.startsWith('.nexus-') || SKIP.has(entry.name)) continue;
    const childAbs = path.join(abs, entry.name);
    const childRel = rel ? `${rel}/${entry.name}` : entry.name;
    try {
      out.push(await toFileInfo(childAbs, childRel));
    } catch {
      // fichier disparu ou lien cassé : on l'ignore
    }
    if (out.length >= 2000) break;
  }

  out.sort((a, b) => {
    if (a.isDir !== b.isDir) return a.isDir ? -1 : 1;
    return a.name.localeCompare(b.name, 'fr', { numeric: true, sensitivity: 'base' });
  });
  return out;
}

export async function storageStats(root: string) {
  try {
    const stats = await fsp.statfs(root);
    const total = Number(stats.blocks) * Number(stats.bsize);
    const free = Number(stats.bavail) * Number(stats.bsize);
    return { total, free, used: total - free };
  } catch {
    return null;
  }
}

export type NasStatus = {
  online: boolean;
  latencyMs: number;
  total: number;
  free: number;
  used: number;
  checkedAt: number;
};

const statusCache = new Map<string, { at: number; value: NasStatus }>();

export async function nasStatus(root: string): Promise<NasStatus> {
  const cached = statusCache.get(root);
  if (cached && Date.now() - cached.at < 5000) return cached.value;

  const started = Date.now();
  let online = false;
  try {
    await fsp.access(root);
    await fsp.readdir(root);
    online = true;
  } catch {
    online = false;
  }
  const stats = online ? await storageStats(root) : null;
  const value: NasStatus = {
    online,
    latencyMs: Date.now() - started,
    total: stats?.total ?? 0,
    free: stats?.free ?? 0,
    used: stats?.used ?? 0,
    checkedAt: Date.now(),
  };
  statusCache.set(root, { at: Date.now(), value });
  return value;
}

const MIME: Record<string, string> = {
  pdf: 'application/pdf',
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  avif: 'image/avif',
  svg: 'image/svg+xml',
  txt: 'text/plain; charset=utf-8',
  md: 'text/markdown; charset=utf-8',
  markdown: 'text/markdown; charset=utf-8',
  csv: 'text/csv; charset=utf-8',
  json: 'application/json; charset=utf-8',
  html: 'text/html; charset=utf-8',
  htm: 'text/html; charset=utf-8',
  mp4: 'video/mp4',
  m4v: 'video/mp4',
  webm: 'video/webm',
  mov: 'video/quicktime',
  mp3: 'audio/mpeg',
  m4a: 'audio/mp4',
  wav: 'audio/wav',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  zip: 'application/zip',
};

export const mimeFor = (ext: string) => MIME[ext.toLowerCase()] ?? 'application/octet-stream';

export async function makeDir(root: string, parentRel: string, name: string) {
  const clean = name.trim().replace(/[\\/:*?"<>|]/g, '').slice(0, 120);
  if (!clean) throw new HttpError(400, 'Nom de dossier invalide.');
  const parent = await resolvePath(root, parentRel, { mustExist: true });
  const dest = path.join(parent.abs, clean);
  if (!inside(root, dest)) throw new HttpError(403, 'Chemin hors de l’espace.');
  try {
    await fsp.mkdir(dest);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'EEXIST') throw new HttpError(409, 'Ce dossier existe déjà.');
    throw error;
  }
  return parent.rel ? `${parent.rel}/${clean}` : clean;
}

export async function rename(root: string, rel: string, name: string) {
  const clean = name.trim().replace(/[\\/:*?"<>|]/g, '').slice(0, 180);
  if (!clean) throw new HttpError(400, 'Nom invalide.');
  const source = await resolvePath(root, rel, { mustExist: true });
  const dest = path.join(path.dirname(source.abs), clean);
  if (!inside(root, dest)) throw new HttpError(403, 'Chemin hors de l’espace.');
  if (dest === source.abs) return source.rel;
  try {
    await fsp.access(dest);
    throw new HttpError(409, 'Un fichier porte déjà ce nom.');
  } catch (error) {
    if (error instanceof HttpError) throw error;
  }
  await fsp.rename(source.abs, dest);
  return source.rel ? `${path.posix.dirname(source.rel)}/${clean}`.replace(/^\.\//, '') : clean;
}

async function copyRecursive(source: string, dest: string) {
  const stat = await fsp.stat(source);
  if (stat.isDirectory()) {
    await fsp.mkdir(dest, { recursive: true });
    for (const entry of await fsp.readdir(source)) {
      await copyRecursive(path.join(source, entry), path.join(dest, entry));
    }
  } else {
    await fsp.mkdir(path.dirname(dest), { recursive: true });
    await fsp.copyFile(source, dest);
  }
}

export async function move(root: string, rel: string, destDirRel: string) {
  const source = await resolvePath(root, rel, { mustExist: true });
  const destDir = await resolvePath(root, destDirRel, { mustExist: true });
  if (!destDir.abs || !inside(root, destDir.abs)) throw new HttpError(403, 'Chemin hors de l’espace.');
  const dest = path.join(destDir.abs, path.basename(source.abs));
  if (!inside(root, dest)) throw new HttpError(403, 'Chemin hors de l’espace.');
  if (dest === source.abs) return destDirRel;
  try {
    await fsp.access(dest);
    throw new HttpError(409, 'Un fichier porte déjà ce nom dans le dossier de destination.');
  } catch (error) {
    if (error instanceof HttpError) throw error;
  }
  try {
    await fsp.rename(source.abs, dest);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EXDEV') throw error;
    await copyRecursive(source.abs, dest);
    await fsp.rm(source.abs, { recursive: true, force: true });
  }
  return destDirRel ? `${destDirRel}/${path.basename(dest)}` : path.basename(dest);
}

export async function trash(root: string, rels: string[]): Promise<string[]> {
  const day = new Date().toISOString().slice(0, 10);
  const done: string[] = [];
  for (const rel of rels.slice(0, 100)) {
    const source = await resolvePath(root, rel, { mustExist: true });
    if (!source.rel) throw new HttpError(400, 'Impossible de supprimer la racine.');
    const dest = path.join(root, '.nexus-trash', day, source.rel.split('/').join(path.sep));
    await fsp.mkdir(path.dirname(dest), { recursive: true });
    let target = dest;
    let n = 1;
    while (true) {
      try {
        await fsp.access(target);
        target = `${dest}.${n++}`;
      } catch {
        break;
      }
    }
    try {
      await fsp.rename(source.abs, target);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EXDEV') throw error;
      await copyRecursive(source.abs, target);
      await fsp.rm(source.abs, { recursive: true, force: true });
    }
    done.push(source.rel);
  }
  return done;
}

export async function purgeTrash(root: string, days = 30): Promise<{ removed: number }> {
  const base = path.join(root, '.nexus-trash');
  let entries;
  try {
    entries = await fsp.readdir(base, { withFileTypes: true });
  } catch {
    return { removed: 0 };
  }

  const cutoff = Date.now() - Math.max(1, days) * 24 * 3600_000;
  let removed = 0;
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    const abs = path.join(base, entry.name);
    try {
      const stat = await fsp.stat(abs);
      const dated = /^\d{4}-\d{2}-\d{2}$/.test(entry.name) ? Date.parse(entry.name) : Number.NaN;
      const age = Number.isFinite(dated) ? dated : stat.mtimeMs;
      if (age < cutoff) {
        await fsp.rm(abs, { recursive: true, force: true });
        removed += 1;
      }
    } catch {
      // ignoré
    }
  }
  return { removed };
}

export async function walk(root: string, maxFiles = 20000): Promise<{ rel: string; abs: string; stat: fs.Stats }[]> {
  const out: { rel: string; abs: string; stat: fs.Stats }[] = [];

  async function visit(absDir: string, relDir: string, depth: number) {
    if (depth > 16 || out.length >= maxFiles) return;
    let dir;
    try {
      dir = await fsp.opendir(absDir);
    } catch {
      return;
    }
    for await (const entry of dir) {
      if (entry.name.startsWith('.nexus-') || SKIP.has(entry.name)) continue;
      if (entry.isSymbolicLink()) continue;
      const abs = path.join(absDir, entry.name);
      const rel = relDir ? `${relDir}/${entry.name}` : entry.name;
      if (entry.isDirectory()) {
        await visit(abs, rel, depth + 1);
      } else if (entry.isFile()) {
        try {
          out.push({ rel, abs, stat: await fsp.stat(abs) });
        } catch {
          // ignoré
        }
      }
      if (out.length >= maxFiles) return;
    }
  }

  await visit(root, '', 0);
  return out;
}
