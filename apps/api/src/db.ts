import path from 'node:path';
import { createRequire } from 'node:module';
import { config, type SpaceId } from './config.js';

const require = createRequire(import.meta.url);
// node:sqlite est fourni par Node 22+ : pas de dépendance native à compiler.
const { DatabaseSync } = require('node:sqlite') as {
  DatabaseSync: new (file: string) => any;
};

export const db = new DatabaseSync(path.join(config.dataDir, 'nexus.db'));

db.exec(`
  PRAGMA journal_mode = WAL;
  PRAGMA foreign_keys = ON;

  CREATE TABLE IF NOT EXISTS history (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    space TEXT NOT NULL,
    path TEXT NOT NULL,
    opened_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_history ON history(space, opened_at DESC);

  CREATE TABLE IF NOT EXISTS favorites (
    space TEXT NOT NULL,
    path TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    PRIMARY KEY (space, path)
  );

  CREATE TABLE IF NOT EXISTS tags (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    space TEXT NOT NULL,
    name TEXT NOT NULL,
    color TEXT NOT NULL DEFAULT 'violet',
    UNIQUE(space, name)
  );

  CREATE TABLE IF NOT EXISTS file_tags (
    space TEXT NOT NULL,
    path TEXT NOT NULL,
    tag_id INTEGER NOT NULL,
    PRIMARY KEY (space, path, tag_id)
  );

  CREATE TABLE IF NOT EXISTS docs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    space TEXT NOT NULL,
    path TEXT NOT NULL,
    name TEXT NOT NULL,
    ext TEXT NOT NULL DEFAULT '',
    size INTEGER NOT NULL DEFAULT 0,
    mtime INTEGER NOT NULL DEFAULT 0,
    body TEXT NOT NULL DEFAULT '',
    indexed_at INTEGER NOT NULL DEFAULT 0,
    UNIQUE(space, path)
  );
  CREATE INDEX IF NOT EXISTS idx_docs_space ON docs(space);

  CREATE VIRTUAL TABLE IF NOT EXISTS docs_fts USING fts5(
    space UNINDEXED,
    path UNINDEXED,
    name,
    body,
    tokenize = 'unicode61 remove_diacritics 2'
  );

  CREATE TABLE IF NOT EXISTS settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS audit (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    space TEXT NOT NULL,
    uid TEXT,
    action TEXT NOT NULL,
    path TEXT,
    detail TEXT,
    ok INTEGER NOT NULL DEFAULT 1,
    at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_audit ON audit(space, at DESC);

  CREATE TABLE IF NOT EXISTS hashes (
    space TEXT NOT NULL,
    path TEXT NOT NULL,
    size INTEGER NOT NULL,
    mtime INTEGER NOT NULL,
    hash TEXT NOT NULL,
    PRIMARY KEY (space, path)
  );

  CREATE TABLE IF NOT EXISTS ignored_suggestions (
    space TEXT NOT NULL,
    key TEXT NOT NULL,
    at INTEGER NOT NULL,
    PRIMARY KEY (space, key)
  );
`);

export type DocRow = {
  id: number;
  space: string;
  path: string;
  name: string;
  ext: string;
  size: number;
  mtime: number;
  body: string;
  indexed_at: number;
};

export function addHistory(space: SpaceId, rel: string) {
  db.prepare('INSERT INTO history (space, path, opened_at) VALUES (?, ?, ?)').run(space, rel, Date.now());
  db.prepare(
    'DELETE FROM history WHERE id NOT IN (SELECT id FROM history WHERE space = ? ORDER BY opened_at DESC LIMIT 60)',
  ).run(space);
}

export function recentPaths(space: SpaceId, limit = 12): { path: string; opened_at: number }[] {
  return db
    .prepare('SELECT path, opened_at FROM history WHERE space = ? ORDER BY opened_at DESC LIMIT ?')
    .all(space, limit);
}

export function setFavorite(space: SpaceId, rel: string, favorite: boolean) {
  if (favorite) {
    db.prepare('INSERT OR REPLACE INTO favorites (space, path, created_at) VALUES (?, ?, ?)').run(
      space,
      rel,
      Date.now(),
    );
  } else {
    db.prepare('DELETE FROM favorites WHERE space = ? AND path = ?').run(space, rel);
  }
}

export function isFavorite(space: SpaceId, rel: string): boolean {
  return Boolean(db.prepare('SELECT 1 FROM favorites WHERE space = ? AND path = ?').get(space, rel));
}

export function favoritePaths(space: SpaceId): string[] {
  return db
    .prepare('SELECT path FROM favorites WHERE space = ? ORDER BY created_at DESC')
    .all(space)
    .map((row: { path: string }) => row.path);
}

export type Tag = { id: number; name: string; color: string; count: number };

export function listTags(space: SpaceId): Tag[] {
  return db
    .prepare(
      `SELECT t.id, t.name, t.color, COUNT(ft.path) AS count
       FROM tags t LEFT JOIN file_tags ft ON ft.tag_id = t.id AND ft.space = t.space
       WHERE t.space = ? GROUP BY t.id ORDER BY t.name COLLATE NOCASE`,
    )
    .all(space)
    .map((row: any) => ({ id: Number(row.id), name: row.name, color: row.color, count: Number(row.count) }));
}

export function createTag(space: SpaceId, name: string, color = 'violet') {
  const clean = name.trim().slice(0, 40);
  if (!clean) return null;
  db.prepare('INSERT INTO tags (space, name, color) VALUES (?, ?, ?) ON CONFLICT(space, name) DO NOTHING').run(
    space,
    clean,
    color,
  );
  const row = db.prepare('SELECT id FROM tags WHERE space = ? AND name = ?').get(space, clean) as
    | { id: number }
    | undefined;
  return row ? Number(row.id) : null;
}

export function deleteTag(space: SpaceId, id: number) {
  db.prepare('DELETE FROM file_tags WHERE space = ? AND tag_id = ?').run(space, id);
  db.prepare('DELETE FROM tags WHERE space = ? AND id = ?').run(space, id);
}

export function tagsFor(space: SpaceId, rel: string): Tag[] {
  return db
    .prepare(
      `SELECT t.id, t.name, t.color FROM tags t
       JOIN file_tags ft ON ft.tag_id = t.id AND ft.space = t.space
       WHERE ft.space = ? AND ft.path = ? ORDER BY t.name COLLATE NOCASE`,
    )
    .all(space, rel)
    .map((row: any) => ({ id: Number(row.id), name: row.name, color: row.color, count: 0 }));
}

export function setFileTags(space: SpaceId, rel: string, names: string[]) {
  db.prepare('DELETE FROM file_tags WHERE space = ? AND path = ?').run(space, rel);
  for (const name of [...new Set(names.map((n) => n.trim()).filter(Boolean))].slice(0, 12)) {
    const id = createTag(space, name);
    if (id) {
      db.prepare('INSERT OR IGNORE INTO file_tags (space, path, tag_id) VALUES (?, ?, ?)').run(space, rel, id);
    }
  }
}

export function upsertDoc(input: {
  space: SpaceId;
  path: string;
  name: string;
  ext: string;
  size: number;
  mtime: number;
  body: string;
  indexedAt?: number;
}) {
  const indexedAt = input.indexedAt ?? Date.now();
  const existing = db
    .prepare('SELECT id FROM docs WHERE space = ? AND path = ?')
    .get(input.space, input.path) as { id: number } | undefined;

  if (existing) {
    db.prepare(
      'UPDATE docs SET name = ?, ext = ?, size = ?, mtime = ?, body = ?, indexed_at = ? WHERE id = ?',
    ).run(input.name, input.ext, input.size, input.mtime, input.body, indexedAt, existing.id);
    db.prepare('DELETE FROM docs_fts WHERE rowid = ?').run(existing.id);
    db.prepare('INSERT INTO docs_fts (rowid, space, path, name, body) VALUES (?, ?, ?, ?, ?)').run(
      existing.id,
      input.space,
      input.path,
      input.name,
      input.body,
    );
    return Number(existing.id);
  }

  const info = db
    .prepare(
      'INSERT INTO docs (space, path, name, ext, size, mtime, body, indexed_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
    )
    .run(input.space, input.path, input.name, input.ext, input.size, input.mtime, input.body, indexedAt);
  const id = Number(info.lastInsertRowid);
  db.prepare('INSERT INTO docs_fts (rowid, space, path, name, body) VALUES (?, ?, ?, ?, ?)').run(
    id,
    input.space,
    input.path,
    input.name,
    input.body,
  );
  return id;
}

export function getDoc(space: SpaceId, rel: string): DocRow | undefined {
  return db.prepare('SELECT * FROM docs WHERE space = ? AND path = ?').get(space, rel);
}

export function docsPaths(space: SpaceId): { path: string; mtime: number; size: number }[] {
  return db.prepare('SELECT path, mtime, size FROM docs WHERE space = ?').all(space);
}

export function deleteDoc(space: SpaceId, rel: string) {
  const row = db.prepare('SELECT id FROM docs WHERE space = ? AND path = ?').get(space, rel) as
    | { id: number }
    | undefined;
  if (!row) return;
  db.prepare('DELETE FROM docs_fts WHERE rowid = ?').run(row.id);
  db.prepare('DELETE FROM docs WHERE id = ?').run(row.id);
}

export function counts(space: SpaceId) {
  const total = db.prepare('SELECT COUNT(*) AS c FROM docs WHERE space = ?').get(space) as { c: number };
  const text = db
    .prepare("SELECT COUNT(*) AS c FROM docs WHERE space = ? AND body <> ''")
    .get(space) as { c: number };
  const tags = db.prepare('SELECT COUNT(*) AS c FROM tags WHERE space = ?').get(space) as { c: number };
  return { indexed: Number(total.c), withText: Number(text.c), tags: Number(tags.c) };
}

const likePrefix = (prefix: string) => `${prefix.replace(/[\\%_]/g, '\\$&')}/%`;

/** Met à jour favoris, historique, tags et index quand un fichier est renommé/déplacé. */
export function migratePath(space: SpaceId, from: string, to: string) {
  if (from === to) return;
  const like = likePrefix(from);

  const favorites = db
    .prepare("SELECT path, created_at FROM favorites WHERE space = ? AND (path = ? OR path LIKE ? ESCAPE '\\')")
    .all(space, from, like) as { path: string; created_at: number }[];
  for (const row of favorites) {
    const next = to + row.path.slice(from.length);
    db.prepare('INSERT OR REPLACE INTO favorites (space, path, created_at) VALUES (?, ?, ?)').run(
      space,
      next,
      row.created_at,
    );
    db.prepare('DELETE FROM favorites WHERE space = ? AND path = ?').run(space, row.path);
  }

  const history = db
    .prepare("SELECT id, path FROM history WHERE space = ? AND (path = ? OR path LIKE ? ESCAPE '\\')")
    .all(space, from, like) as { id: number; path: string }[];
  for (const row of history) {
    db.prepare('UPDATE history SET path = ? WHERE id = ?').run(to + row.path.slice(from.length), row.id);
  }

  const tagged = db
    .prepare("SELECT path, tag_id FROM file_tags WHERE space = ? AND (path = ? OR path LIKE ? ESCAPE '\\')")
    .all(space, from, like) as { path: string; tag_id: number }[];
  for (const row of tagged) {
    const next = to + row.path.slice(from.length);
    db.prepare('INSERT OR IGNORE INTO file_tags (space, path, tag_id) VALUES (?, ?, ?)').run(
      space,
      next,
      row.tag_id,
    );
    db.prepare('DELETE FROM file_tags WHERE space = ? AND path = ?').run(space, row.path);
  }

  const docs = db
    .prepare("SELECT id, path, name FROM docs WHERE space = ? AND (path = ? OR path LIKE ? ESCAPE '\\')")
    .all(space, from, like) as { id: number; path: string; name: string }[];
  for (const row of docs) {
    const next = to + row.path.slice(from.length);
    const name = next.split('/').pop() ?? row.name;
    db.prepare('UPDATE docs SET path = ?, name = ? WHERE id = ?').run(next, name, row.id);
    db.prepare('DELETE FROM docs_fts WHERE rowid = ?').run(row.id);
    const full = db.prepare('SELECT body FROM docs WHERE id = ?').get(row.id) as { body: string };
    db.prepare('INSERT INTO docs_fts (rowid, space, path, name, body) VALUES (?, ?, ?, ?, ?)').run(
      row.id,
      space,
      next,
      name,
      full.body,
    );
  }
}

/** Oublie toutes les références à un chemin supprimé. */
export function forgetPath(space: SpaceId, prefix: string) {
  const like = likePrefix(prefix);
  const docs = db
    .prepare("SELECT id FROM docs WHERE space = ? AND (path = ? OR path LIKE ? ESCAPE '\\')")
    .all(space, prefix, like) as { id: number }[];
  for (const row of docs) {
    db.prepare('DELETE FROM docs_fts WHERE rowid = ?').run(row.id);
  }
  db.prepare("DELETE FROM docs WHERE space = ? AND (path = ? OR path LIKE ? ESCAPE '\\')").run(space, prefix, like);
  db.prepare("DELETE FROM favorites WHERE space = ? AND (path = ? OR path LIKE ? ESCAPE '\\')").run(
    space,
    prefix,
    like,
  );
  db.prepare("DELETE FROM history WHERE space = ? AND (path = ? OR path LIKE ? ESCAPE '\\')").run(
    space,
    prefix,
    like,
  );
  db.prepare("DELETE FROM file_tags WHERE space = ? AND (path = ? OR path LIKE ? ESCAPE '\\')").run(
    space,
    prefix,
    like,
  );
}

export function normalizeSearchTerm(input: string): string {
  return input
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase();
}

export type SearchHit = {
  path: string;
  name: string;
  ext: string;
  size: number;
  mtime: number;
  snippet: string;
  score: number;
  isDir: boolean;
};

export function searchDocs(space: SpaceId, query: string, limit = 40): SearchHit[] {
  const normalized = normalizeSearchTerm(query);
  const terms = normalized.match(/[\p{L}\p{N}]+/gu) ?? [];
  if (!terms.length) return [];

  const match = terms
    .slice(0, 8)
    .map((term) => `"${term.replace(/"/g, '""')}"*`)
    .join(' AND ');

  try {
    return db
      .prepare(
        `SELECT d.path, d.name, d.ext, d.size, d.mtime,
                snippet(docs_fts, 3, '<<', '>>', ' … ', 14) AS snippet,
                bm25(docs_fts) AS score
         FROM docs_fts
         JOIN docs d ON d.id = docs_fts.rowid
         WHERE docs_fts MATCH ? AND d.space = ?
         ORDER BY score ASC
         LIMIT ?`,
      )
      .all(match, space, limit)
      .map((row: any) => ({
        path: row.path,
        name: row.name,
        ext: row.ext,
        size: Number(row.size),
        mtime: Number(row.mtime),
        snippet: String(row.snippet ?? ''),
        score: Number(row.score),
        isDir: false,
      }));
  } catch {
    return [];
  }
}

/** Recherche élargie : contenu/nom (FTS), tags, dossiers, type de fichier. */
export function searchAll(space: SpaceId, query: string, limit = 40): SearchHit[] {
  const results = searchDocs(space, query, limit);
  const seen = new Set(results.map((hit) => hit.path));
  const needle = normalizeSearchTerm(query).trim();
  if (!needle) return results;

  const like = `%${needle.replace(/[%_]/g, '')}%`;

  const tagRows = db
    .prepare(
      `SELECT DISTINCT ft.path, t.name AS tag, d.name, d.ext, d.size, d.mtime
       FROM file_tags ft
       JOIN tags t ON t.id = ft.tag_id AND t.space = ft.space
       LEFT JOIN docs d ON d.space = ft.space AND d.path = ft.path
       WHERE ft.space = ? AND lower(t.name) LIKE ?
       LIMIT 15`,
    )
    .all(space, like) as { path: string; tag: string; name: string | null; ext: string | null; size: number | null; mtime: number | null }[];

  for (const row of tagRows) {
    if (seen.has(row.path)) continue;
    seen.add(row.path);
    results.push({
      path: row.path,
      name: row.name ?? row.path.split('/').pop() ?? row.path,
      ext: row.ext ?? '',
      size: Number(row.size ?? 0),
      mtime: Number(row.mtime ?? 0),
      snippet: `Tag : ${row.tag}`,
      score: -0.5,
      isDir: false,
    });
  }

  const typeRows = db
    .prepare('SELECT path, name, ext, size, mtime FROM docs WHERE space = ? AND lower(ext) = ? LIMIT 12')
    .all(space, needle) as { path: string; name: string; ext: string; size: number; mtime: number }[];

  for (const row of typeRows) {
    if (seen.has(row.path)) continue;
    seen.add(row.path);
    results.push({
      path: row.path,
      name: row.name,
      ext: row.ext,
      size: Number(row.size),
      mtime: Number(row.mtime),
      snippet: `Type : ${row.ext.toUpperCase()}`,
      score: -0.6,
      isDir: false,
    });
  }

  const pathRows = db.prepare('SELECT DISTINCT path FROM docs WHERE space = ?').all(space) as { path: string }[];
  const directories = new Set<string>();
  for (const row of pathRows) {
    const parts = row.path.split('/');
    for (let index = 1; index < parts.length; index += 1) directories.add(parts.slice(0, index).join('/'));
  }

  const dirHits: SearchHit[] = [];
  for (const dir of directories) {
    if (dirHits.length >= 10) break;
    if (seen.has(dir)) continue;
    if (!normalizeSearchTerm(dir).includes(needle)) continue;
    dirHits.push({
      path: dir,
      name: dir.split('/').pop() ?? dir,
      ext: '',
      size: 0,
      mtime: 0,
      snippet: `Dossier : ${dir}`,
      score: -1,
      isDir: true,
    });
  }

  return [...results.slice(0, limit), ...dirHits];
}

// ---------------------------------------------------------------- settings

export function getSetting(key: string, fallback = ''): string {
  const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(key) as { value: string } | undefined;
  return row?.value ?? fallback;
}

export function setSetting(key: string, value: string) {
  db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(
    key,
    value,
  );
}

// ------------------------------------------------------------------- audit

export type AuditEntry = {
  id: number;
  action: string;
  path: string | null;
  detail: string | null;
  ok: boolean;
  at: number;
};

export function addAudit(input: {
  space: SpaceId;
  uid?: string;
  action: string;
  path?: string;
  detail?: string;
  ok?: boolean;
}) {
  db.prepare('INSERT INTO audit (space, uid, action, path, detail, ok, at) VALUES (?, ?, ?, ?, ?, ?, ?)').run(
    input.space,
    input.uid ?? null,
    input.action,
    input.path ?? null,
    input.detail ?? null,
    input.ok === false ? 0 : 1,
    Date.now(),
  );
}

export function listAudit(space: SpaceId, limit = 100): AuditEntry[] {
  return db
    .prepare('SELECT id, action, path, detail, ok, at FROM audit WHERE space = ? ORDER BY at DESC LIMIT ?')
    .all(space, limit)
    .map((row: any) => ({
      id: Number(row.id),
      action: row.action,
      path: row.path,
      detail: row.detail,
      ok: Boolean(row.ok),
      at: Number(row.at),
    }));
}

// ------------------------------------------------------------------ hashes

export function getStoredHash(space: SpaceId, path: string, size: number, mtime: number): string | null {
  const row = db
    .prepare('SELECT hash FROM hashes WHERE space = ? AND path = ? AND size = ? AND mtime = ?')
    .get(space, path, size, mtime) as { hash: string } | undefined;
  return row?.hash ?? null;
}

export function storeHash(space: SpaceId, path: string, size: number, mtime: number, hash: string) {
  db.prepare(
    'INSERT INTO hashes (space, path, size, mtime, hash) VALUES (?, ?, ?, ?, ?) ON CONFLICT(space, path) DO UPDATE SET size = excluded.size, mtime = excluded.mtime, hash = excluded.hash',
  ).run(space, path, size, mtime, hash);
}

export function dropHash(space: SpaceId, path: string) {
  db.prepare('DELETE FROM hashes WHERE space = ? AND path = ?').run(space, path);
}

// ------------------------------------------------------------- suggestions

export function ignoredSuggestions(space: SpaceId): Set<string> {
  const rows = db.prepare('SELECT key FROM ignored_suggestions WHERE space = ?').all(space) as { key: string }[];
  return new Set(rows.map((row) => row.key));
}

export function ignoreSuggestion(space: SpaceId, key: string) {
  db.prepare('INSERT OR REPLACE INTO ignored_suggestions (space, key, at) VALUES (?, ?, ?)').run(
    space,
    key,
    Date.now(),
  );
}

// ---------------------------------------------------------------- documents

export function allDocs(space: SpaceId) {
  return db
    .prepare(
      'SELECT path, name, ext, size, mtime, substr(body, 1, 20000) AS body FROM docs WHERE space = ? ORDER BY mtime DESC',
    )
    .all(space) as { path: string; name: string; ext: string; size: number; mtime: number; body: string }[];
}

export function allDocMeta(space: SpaceId) {
  return db
    .prepare('SELECT path, name, ext, size, mtime FROM docs WHERE space = ? ORDER BY size DESC')
    .all(space) as { path: string; name: string; ext: string; size: number; mtime: number }[];
}
