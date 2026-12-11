import path from 'node:path';
import { rootFor, type SpaceId } from './config.js';
import { deleteDoc, docsPaths, getDoc, upsertDoc } from './db.js';
import { extractText, EXTRACTABLE, ocrAvailable, ocrDocument } from './extract.js';
import { walk } from './files.js';
import { HttpError } from './http-error.js';

export const indexState = {
  running: false,
  space: null as SpaceId | null,
  scanned: 0,
  total: 0,
  indexed: 0,
  extracted: 0,
  ocr: 0,
  startedAt: 0,
  finishedAt: 0,
  error: '',
};

const MAX_SIZE = 25 * 1024 * 1024;
const IMAGE_EXT = new Set(['jpg', 'jpeg', 'png', 'tif', 'tiff', 'bmp', 'webp']);

export async function scanSpace(space: SpaceId) {
  if (indexState.running) {
    throw new HttpError(409, 'Une indexation est déjà en cours.');
  }

  const root = rootFor(space);
  indexState.running = true;
  indexState.space = space;
  indexState.scanned = 0;
  indexState.total = 0;
  indexState.indexed = 0;
  indexState.extracted = 0;
  indexState.ocr = 0;
  indexState.startedAt = Date.now();
  indexState.finishedAt = 0;
  indexState.error = '';

  try {
    const entries = await walk(root);
    indexState.total = entries.length;
    const seen = new Set<string>();

    for (const entry of entries) {
      seen.add(entry.rel);
      indexState.scanned += 1;

      const ext = path.extname(entry.abs).slice(1).toLowerCase();
      const mtime = Math.round(entry.stat.mtimeMs);
      const size = entry.stat.size;
      const existing = getDoc(space, entry.rel);

      if (existing && existing.mtime === mtime && existing.size === size && existing.indexed_at !== 0) {
        if (indexState.scanned % 25 === 0) await new Promise((resolve) => setImmediate(resolve));
        continue;
      }

      let body = '';
      if ((EXTRACTABLE.has(ext) || IMAGE_EXT.has(ext)) && size <= MAX_SIZE) {
        try {
          body = await extractText(entry.abs, ext);
          indexState.extracted += 1;
        } catch {
          body = '';
        }
        if (body.trim().length < 30 && ocrAvailable() && (IMAGE_EXT.has(ext) || ext === 'pdf')) {
          try {
            const ocr = await ocrDocument(entry.abs, ext);
            if (ocr.trim().length > 0) {
              body = ocr;
              indexState.ocr += 1;
            }
          } catch {
            // OCR indisponible pour ce fichier
          }
        }
      }

      upsertDoc({
        space,
        path: entry.rel,
        name: path.basename(entry.abs),
        ext,
        size,
        mtime,
        body,
      });
      indexState.indexed += 1;

      if (indexState.scanned % 10 === 0) {
        await new Promise((resolve) => setImmediate(resolve));
      }
    }

    for (const doc of docsPaths(space)) {
      if (!seen.has(doc.path)) deleteDoc(space, doc.path);
    }

    indexState.finishedAt = Date.now();
  } catch (error) {
    indexState.error = error instanceof Error ? error.message : 'Erreur inconnue';
    indexState.finishedAt = Date.now();
    throw error;
  } finally {
    indexState.running = false;
  }
}
