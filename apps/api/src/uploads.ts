import { randomUUID } from 'node:crypto';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { config, rootFor, type SpaceId } from './config.js';
import { upsertDoc } from './db.js';
import { resolvePath } from './files.js';
import { HttpError } from './http-error.js';

const CHUNK_SIZE = 4 * 1024 * 1024;
const MAX_SIZE = 20 * 1024 * 1024 * 1024;

type Session = {
  id: string;
  space: SpaceId;
  dir: string;
  name: string;
  size: number;
  temp: string;
  chunks: Set<number>;
  bytes: number;
  createdAt: number;
  queue: Promise<void>;
};

const sessions = new Map<string, Session>();

function sanitizeName(name: string): string {
  const base = name.split(/[\\/]/).pop() ?? '';
  const clean = base
    .replace(/[\u0000-\u001f<>:"|?*]/g, '')
    .replace(/\s+$/g, '')
    .trim();
  if (!clean || clean === '.' || clean === '..') throw new HttpError(400, 'Nom de fichier invalide.');
  return clean.slice(0, 180);
}

export async function initUpload(space: SpaceId, dir: string, name: string, size: number) {
  const clean = sanitizeName(name);
  if (!Number.isFinite(size) || size < 0 || size > MAX_SIZE) {
    throw new HttpError(400, 'Taille de fichier invalide.');
  }
  const destDir = await resolvePath(rootFor(space), dir, { mustExist: true });
  const target = path.join(destDir.abs, clean);
  try {
    await fsp.access(target);
    throw new HttpError(409, 'Ce fichier existe déjà.');
  } catch (error) {
    if (error instanceof HttpError) throw error;
  }

  const id = randomUUID();
  const temp = path.join(config.uploadsDir, `${id}.part`);
  await fsp.writeFile(temp, new Uint8Array(0));

  sessions.set(id, {
    id,
    space,
    dir: destDir.rel,
    name: clean,
    size,
    temp,
    chunks: new Set(),
    bytes: 0,
    createdAt: Date.now(),
    queue: Promise.resolve(),
  });

  return { id, chunkSize: CHUNK_SIZE, name: clean, totalChunks: Math.ceil(size / CHUNK_SIZE) };
}

export async function writeChunk(space: SpaceId, id: string, index: number, buffer: Buffer) {
  const session = sessions.get(id);
  if (!session || session.space !== space) throw new HttpError(404, 'Transfert inconnu.');
  const total = Math.max(1, Math.ceil(session.size / CHUNK_SIZE));
  if (!Number.isInteger(index) || index < 0 || index >= total) throw new HttpError(400, 'Morceau invalide.');
  if (!buffer?.length || buffer.length > CHUNK_SIZE) throw new HttpError(400, 'Morceau invalide.');

  const offset = index * CHUNK_SIZE;
  const expected = Math.min(CHUNK_SIZE, session.size - offset);
  if (buffer.length !== expected) {
    throw new HttpError(400, `Morceau inattendu : ${buffer.length} octets au lieu de ${expected}.`);
  }

  const work = session.queue.then(async () => {
    const handle = await fsp.open(session.temp, 'r+');
    try {
      await handle.write(buffer, 0, buffer.length, offset);
    } finally {
      await handle.close();
    }
    if (!session.chunks.has(index)) {
      session.chunks.add(index);
      session.bytes += buffer.length;
    }
  });
  session.queue = work.catch(() => undefined);
  await work;

  return { received: session.chunks.size, total, bytes: session.bytes };
}

export async function completeUpload(space: SpaceId, id: string) {
  const session = sessions.get(id);
  if (!session || session.space !== space) throw new HttpError(404, 'Transfert inconnu.');
  await session.queue;

  const total = Math.ceil(session.size / CHUNK_SIZE);
  if (session.chunks.size !== total) {
    throw new HttpError(409, `Transfert incomplet (${session.chunks.size}/${total}).`);
  }

  const stat = await fsp.stat(session.temp);
  if (stat.size !== session.size) throw new HttpError(409, 'Fichier incomplet.');

  const destDir = await resolvePath(rootFor(space), session.dir, { mustExist: true });
  const target = path.join(destDir.abs, session.name);
  try {
    await fsp.access(target);
    throw new HttpError(409, 'Ce fichier existe déjà.');
  } catch (error) {
    if (error instanceof HttpError) throw error;
  }

  try {
    await fsp.rename(session.temp, target);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EXDEV') throw error;
    await fsp.copyFile(session.temp, target);
    await fsp.unlink(session.temp);
  }

  sessions.delete(id);

  const ext = path.extname(target).slice(1).toLowerCase();
  const rel = destDir.rel ? `${destDir.rel}/${session.name}` : session.name;
  const finalStat = await fsp.stat(target);

  upsertDoc({
    space,
    path: rel,
    name: session.name,
    ext,
    size: session.size,
    mtime: Math.round(finalStat.mtimeMs),
    body: '',
    indexedAt: 0,
  });

  return {
    name: session.name,
    path: rel,
    isDir: false,
    size: session.size,
    mtime: Math.round(finalStat.mtimeMs),
    ext,
  };
}

export function cancelUpload(space: SpaceId, id: string) {
  const session = sessions.get(id);
  if (!session || session.space !== space) return;
  sessions.delete(id);
  fsp.unlink(session.temp).catch(() => undefined);
}

setInterval(() => {
  const cutoff = Date.now() - 2 * 3_600_000;
  for (const [id, session] of sessions) {
    if (session.createdAt < cutoff) {
      sessions.delete(id);
      fsp.unlink(session.temp).catch(() => undefined);
    }
  }
}, 10 * 60_000).unref();
