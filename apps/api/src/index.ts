import Fastify from 'fastify';
import cors from '@fastify/cors';
import fastifyStatic from '@fastify/static';
import { createReadStream, existsSync } from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  config,
  isSpace,
  nameFor,
  rootFor,
  spaceIds,
  type SpaceId,
} from './config.js';
import { authenticate, devAutologin, devLogin, sessionFor, signMedia, verifyFirebaseToken, verifyMedia, type AuthUser } from './auth.js';
import {
  addAudit,
  addHistory,
  counts,
  createTag,
  deleteTag,
  favoritePaths,
  isFavorite,
  listAudit,
  listTags,
  migratePath,
  forgetPath,
  recentPaths,
  searchAll,
  searchDocs,
  setFavorite,
  setFileTags,
  tagsFor,
  getDoc,
  listTags as allTags,
} from './db.js';
import {
  listDir,
  makeDir,
  mimeFor,
  move,
  nasStatus,
  purgeTrash,
  rename,
  resolvePath,
  toFileInfo,
  trash,
} from './files.js';
import { indexState, scanSpace } from './indexer.js';
import { completeUpload, initUpload, writeChunk } from './uploads.js';
import { HttpError } from './http-error.js';
import { aiConfig, aiConsent, aiReady, ask as askAi, setAiConsent, summarize } from './ai.js';
import { applySuggestion, findDuplicates, folderSize, ignoreSuggestion, suggestions } from './insights.js';
import { ocrAvailable, ocrPdfAvailable } from './extract.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const webDist = path.resolve(here, '../../web/dist');
const hasWeb = existsSync(path.join(webDist, 'index.html'));

const app = Fastify({
  logger: {
    level: process.env.LOG_LEVEL ?? 'info',
    serializers: {
      req(request: any) {
        return { method: request.method, url: String(request.url ?? '').split('?')[0] };
      },
      res(reply: any) {
        return { statusCode: reply.statusCode };
      },
    },
  },
  bodyLimit: 8 * 1024 * 1024,
});

await app.register(cors, { origin: config.corsOrigin.split(',').map((value) => value.trim()) });

app.setErrorHandler((error, request, reply) => {
  const status = error instanceof HttpError ? error.status : Number((error as any).statusCode ?? 500);
  if (status >= 500) request.log.error({ err: error }, 'server_error');
  reply.code(status).type('application/json').send({ error: status >= 500 ? 'Erreur serveur.' : (error as Error).message });
});

app.addContentTypeParser(
  'application/octet-stream',
  { parseAs: 'buffer', bodyLimit: 8 * 1024 * 1024 },
  (_request, body, done) => done(null, body),
);

// Autorise les POST sans corps même si le client annonce du JSON (ex. /complete).
app.addContentTypeParser('application/json', { parseAs: 'string' }, (_request, body, done) => {
  const text = typeof body === 'string' ? body.trim() : '';
  if (!text) return done(null, {});
  try {
    done(null, JSON.parse(text));
  } catch (error) {
    done(error as Error, undefined);
  }
});

app.addHook('onSend', async (_request, reply, payload) => {
  reply.header('X-Content-Type-Options', 'nosniff');
  reply.header('Referrer-Policy', 'no-referrer');
  reply.header('X-Frame-Options', 'SAMEORIGIN');
  return payload;
});

const PUBLIC = ['/api/health', '/api/spaces', '/api/auth/login', '/api/auth/dev-login', '/api/auth/firebase'];

const buckets = new Map<string, { count: number; reset: number }>();
function rateLimit(key: string, max: number, windowMs: number): boolean {
  const now = Date.now();
  const bucket = buckets.get(key);
  if (!bucket || bucket.reset < now) {
    buckets.set(key, { count: 1, reset: now + windowMs });
    return true;
  }
  bucket.count += 1;
  return bucket.count <= max;
}
setInterval(() => {
  const now = Date.now();
  for (const [key, bucket] of buckets) if (bucket.reset < now) buckets.delete(key);
}, 5 * 60_000).unref();

app.addHook('onRequest', async (request, reply) => {
  const url = String(request.raw.url ?? '');
  if (!url.startsWith('/api/')) return;
  const pathname = url.split('?')[0];

  if (
    (pathname === '/api/auth/login' ||
      pathname === '/api/auth/dev-login' ||
      pathname === '/api/auth/firebase') &&
    !rateLimit(`auth:${request.ip}`, 12, 60_000)
  ) {
    return reply.code(429).send({ error: 'Trop de tentatives. Réessaie dans une minute.' });
  }

  if (PUBLIC.includes(pathname)) return;

  if ((pathname === '/api/ai/ask' || pathname === '/api/ai/summarize') && !rateLimit(`ai:${request.ip}`, 30, 60_000)) {
    return reply.code(429).send({ error: 'Trop de questions en une minute. Patiente un instant.' });
  }

  if (pathname.startsWith('/api/fs/raw')) {
    const mk = (request.query as any)?.mk;
    const space = verifyMedia(typeof mk === 'string' ? mk : undefined);
    if (!space) return reply.code(401).send({ error: 'Lien média invalide ou expiré.' });
    (request as any).mediaSpace = space;
    return;
  }

  const user = await authenticate(request.headers.authorization);
  if (!user) return reply.code(401).send({ error: 'Authentification requise.' });
  (request as any).user = user;
});

const currentUser = (request: any) => request.user as AuthUser;

app.get('/api/health', async () => {
  const ai = aiConfig();
  return {
    ok: true,
    version: '0.2.0',
    authMode: config.authMode,
    devAutologin: config.devAutologin,
    ai: { configured: aiReady(), provider: ai.provider || null, model: ai.model || null },
    ocr: { enabled: ocrAvailable(), pdf: ocrPdfAvailable() },
    web: hasWeb,
  };
});

app.get('/api/spaces', async () => ({
  spaces: spaceIds.map((id) => ({ id, name: nameFor(id) })),
}));

app.post('/api/auth/login', async (request) => {
  const body = (request.body ?? {}) as { space?: unknown; password?: unknown };
  const session = await devLogin(body.space, body.password);
  addAudit({ space: session.space, action: 'login', detail: session.mode });
  return session;
});

app.post('/api/auth/firebase', async (request) => {
  const body = (request.body ?? {}) as { idToken?: string };
  if (!body.idToken) throw new HttpError(400, 'Jeton Firebase manquant.');
  const verified = await verifyFirebaseToken(body.idToken);
  if (!verified) throw new HttpError(401, 'Jeton Firebase invalide, expiré, ou sans espace associé.');
  const session = await sessionFor(verified.space, verified.name, 'firebase');
  addAudit({ space: verified.space, uid: verified.uid, action: 'login', detail: 'firebase' });
  return session;
});

app.post('/api/auth/dev-login', async (request) => {
  const body = (request.body ?? {}) as { space?: unknown };
  const space = (request.query as any)?.space ?? body.space;
  return devAutologin(space);
});

app.get('/api/me', async (request) => {
  const user = currentUser(request);
  return { name: user.name, space: user.space, mode: user.mode, sub: user.sub };
});

app.get('/api/status', async (request) => {
  const user = currentUser(request);
  const root = rootFor(user.space);
  const nas = await nasStatus(root);
  return {
    nas,
    source: { label: config.storageLabel, isNas: config.storageIsNas },
    storage: { total: nas.total, free: nas.free, used: nas.used },
    counts: counts(user.space),
    index: indexState,
    ai: {
      configured: aiReady(),
      consent: aiConsent(user.space),
      provider: aiConfig().provider || null,
      model: aiConfig().model || null,
    },
    ocr: { enabled: ocrAvailable(), pdf: ocrPdfAvailable() },
  };
});

app.get('/api/home', async (request) => {
  const user = currentUser(request);
  const root = rootFor(user.space);
  const status = await nasStatus(root);

  const recents: unknown[] = [];
  for (const item of recentPaths(user.space, 12)) {
    try {
      const { abs } = await resolvePath(root, item.path, { mustExist: true });
      recents.push({ ...(await toFileInfo(abs, item.path)), openedAt: item.opened_at });
    } catch {
      // fichier disparu
    }
  }

  const favorites: unknown[] = [];
  for (const rel of favoritePaths(user.space).slice(0, 24)) {
    try {
      const { abs } = await resolvePath(root, rel, { mustExist: true });
      favorites.push(await toFileInfo(abs, rel));
    } catch {
      // fichier disparu
    }
  }

  return {
    space: { id: user.space, name: nameFor(user.space) },
    source: { label: config.storageLabel, isNas: config.storageIsNas },
    storage: { total: status.total, free: status.free, used: status.used },
    status,
    recents,
    favorites,
    tags: allTags(user.space),
    counts: counts(user.space),
    index: indexState,
    ai: { configured: Boolean(process.env.AI_API_KEY) },
  };
});

app.get('/api/fs/list', async (request) => {
  const user = currentUser(request);
  const root = rootFor(user.space);
  const rel = String((request.query as any)?.path ?? '');
  const entries = await listDir(root, rel);
  const favorites = new Set(favoritePaths(user.space));
  return {
    path: rel,
    entries: entries.map((entry) => ({ ...entry, favorite: favorites.has(entry.path) })),
    status: await nasStatus(root),
  };
});

app.get('/api/fs/stat', async (request) => {
  const user = currentUser(request);
  const root = rootFor(user.space);
  const rel = String((request.query as any)?.path ?? '');
  const { abs } = await resolvePath(root, rel, { mustExist: true });
  const file = await toFileInfo(abs, rel);
  const doc = getDoc(user.space, rel);
  return {
    file: { ...file, favorite: isFavorite(user.space, rel) },
    tags: tagsFor(user.space, rel),
    indexed: Boolean(doc?.indexed_at),
    textLength: doc?.body.length ?? 0,
  };
});

app.post('/api/fs/mkdir', async (request) => {
  const user = currentUser(request);
  const body = (request.body ?? {}) as { path?: string; name?: string };
  const created = await makeDir(rootFor(user.space), body.path ?? '', body.name ?? '');
  return { path: created };
});

app.post('/api/fs/rename', async (request) => {
  const user = currentUser(request);
  const body = (request.body ?? {}) as { path?: string; name?: string };
  const from = String(body.path ?? '');
  if (!from) throw new HttpError(400, 'Chemin manquant.');
  const to = await rename(rootFor(user.space), from, String(body.name ?? ''));
  migratePath(user.space, from, to);
  addAudit({ space: user.space, uid: user.sub, action: 'rename', path: to, detail: from });
  return { path: to };
});

app.post('/api/fs/move', async (request) => {
  const user = currentUser(request);
  const body = (request.body ?? {}) as { path?: string; dest?: string };
  const from = String(body.path ?? '');
  if (!from) throw new HttpError(400, 'Chemin manquant.');
  const to = await move(rootFor(user.space), from, String(body.dest ?? ''));
  migratePath(user.space, from, to);
  addAudit({ space: user.space, uid: user.sub, action: 'move', path: to, detail: from });
  return { path: to };
});

app.post('/api/fs/trash', async (request) => {
  const user = currentUser(request);
  const body = (request.body ?? {}) as { paths?: unknown };
  const paths = Array.isArray(body.paths) ? body.paths.filter((value): value is string => typeof value === 'string') : [];
  if (!paths.length) throw new HttpError(400, 'Aucun fichier sélectionné.');
  const removed = await trash(rootFor(user.space), paths);
  for (const rel of removed) {
    forgetPath(user.space, rel);
    addAudit({ space: user.space, uid: user.sub, action: 'trash', path: rel });
  }
  return { removed };
});

app.post('/api/fs/favorite', async (request) => {
  const user = currentUser(request);
  const body = (request.body ?? {}) as { path?: string; favorite?: boolean };
  const rel = String(body.path ?? '');
  if (!rel) throw new HttpError(400, 'Chemin manquant.');
  await resolvePath(rootFor(user.space), rel, { mustExist: true });
  setFavorite(user.space, rel, Boolean(body.favorite));
  return { path: rel, favorite: Boolean(body.favorite) };
});

app.post('/api/fs/tags', async (request) => {
  const user = currentUser(request);
  const body = (request.body ?? {}) as { path?: string; tags?: unknown };
  const rel = String(body.path ?? '');
  if (!rel) throw new HttpError(400, 'Chemin manquant.');
  await resolvePath(rootFor(user.space), rel, { mustExist: true });
  const tags = Array.isArray(body.tags) ? body.tags.filter((value): value is string => typeof value === 'string') : [];
  setFileTags(user.space, rel, tags);
  return { path: rel, tags: tagsFor(user.space, rel) };
});

app.post('/api/fs/open', async (request) => {
  const user = currentUser(request);
  const body = (request.body ?? {}) as { path?: string };
  const rel = String(body.path ?? '');
  if (!rel) throw new HttpError(400, 'Chemin manquant.');
  await resolvePath(rootFor(user.space), rel, { mustExist: true });
  addHistory(user.space, rel);
  return { ok: true };
});

app.get('/api/tags', async (request) => {
  const user = currentUser(request);
  return { tags: listTags(user.space) };
});

app.post('/api/tags', async (request) => {
  const user = currentUser(request);
  const body = (request.body ?? {}) as { name?: string; color?: string };
  const id = createTag(user.space, String(body.name ?? ''), body.color ?? 'violet');
  if (!id) throw new HttpError(400, 'Nom de tag invalide.');
  return { id, tags: listTags(user.space) };
});

app.delete('/api/tags/:id', async (request) => {
  const user = currentUser(request);
  const id = Number((request.params as any)?.id);
  if (!Number.isInteger(id)) throw new HttpError(400, 'Tag invalide.');
  deleteTag(user.space, id);
  return { tags: listTags(user.space) };
});

app.get('/api/search', async (request) => {
  const user = currentUser(request);
  const query = String((request.query as any)?.q ?? '').trim();
  if (query.length < 2) return { query, results: [], total: 0 };
  const results = searchAll(user.space, query, 40);
  const favorites = new Set(favoritePaths(user.space));
  return {
    query,
    total: results.length,
    results: results.map((hit) => ({ ...hit, favorite: favorites.has(hit.path) })),
    counts: counts(user.space),
  };
});

app.post('/api/index/scan', async (request, reply) => {
  const user = currentUser(request);
  if (indexState.running) throw new HttpError(409, 'Une indexation est déjà en cours.');
  scanSpace(user.space).catch((error) => app.log.error({ err: error }, 'indexation'));
  addAudit({ space: user.space, uid: user.sub, action: 'index_scan' });
  return reply.code(202).send({ started: true });
});

app.get('/api/index/status', async (request) => {
  const user = currentUser(request);
  return { ...indexState, counts: counts(user.space) };
});

app.get('/api/fs/url', async (request) => {
  const user = currentUser(request);
  const rel = String((request.query as any)?.path ?? '');
  await resolvePath(rootFor(user.space), rel, { mustExist: true });
  const key = signMedia(user.space);
  return { url: `/api/fs/raw?path=${encodeURIComponent(rel)}&mk=${encodeURIComponent(key)}` };
});

async function streamFile(
  request: any,
  reply: any,
  abs: string,
  disposition: 'inline' | 'attachment',
): Promise<any> {
  const stat = await fsp.stat(abs);
  const name = path.basename(abs);
  const ext = path.extname(abs).slice(1).toLowerCase();
  const type = mimeFor(ext);

  reply
    .header('Content-Type', type)
    .header('Accept-Ranges', 'bytes')
    .header('Content-Disposition', `${disposition}; filename*=UTF-8''${encodeURIComponent(name)}`);

  const range = request.headers.range as string | undefined;
  if (range) {
    const match = /^bytes=(\d*)-(\d*)$/.exec(range.trim());
    if (match) {
      const size = stat.size;
      let start = match[1] ? Number(match[1]) : Number.NaN;
      let end = match[2] ? Number(match[2]) : Number.NaN;
      if (Number.isNaN(start)) {
        start = size - end;
        end = size - 1;
      } else if (Number.isNaN(end)) {
        end = size - 1;
      }
      if (start >= 0 && end < size && start <= end) {
        reply
          .code(206)
          .header('Content-Range', `bytes ${start}-${end}/${size}`)
          .header('Content-Length', String(end - start + 1));
        return reply.send(createReadStream(abs, { start, end }));
      }
      return reply.code(416).header('Content-Range', `bytes */${size}`).send();
    }
  }

  reply.header('Content-Length', String(stat.size));
  return reply.send(createReadStream(abs));
}

app.get('/api/fs/download', async (request, reply) => {
  const user = currentUser(request);
  const rel = String((request.query as any)?.path ?? '');
  const { abs } = await resolvePath(rootFor(user.space), rel, { mustExist: true });
  const stat = await fsp.stat(abs);
  if (stat.isDirectory()) throw new HttpError(400, 'Un dossier ne peut pas être téléchargé directement.');
  addHistory(user.space, rel);
  addAudit({ space: user.space, uid: user.sub, action: 'download', path: rel });
  return streamFile(request, reply, abs, 'attachment');
});

app.get('/api/fs/raw', async (request, reply) => {
  const space = (request as any).mediaSpace as SpaceId;
  const rel = String((request.query as any)?.path ?? '');
  const { abs } = await resolvePath(rootFor(space), rel, { mustExist: true });
  const stat = await fsp.stat(abs);
  if (stat.isDirectory()) throw new HttpError(400, 'Dossier.');
  return streamFile(request, reply, abs, 'inline');
});

app.post('/api/fs/upload/init', async (request) => {
  const user = currentUser(request);
  const body = (request.body ?? {}) as { path?: string; name?: string; size?: number };
  return initUpload(user.space, String(body.path ?? ''), String(body.name ?? ''), Number(body.size ?? -1));
});

app.put('/api/fs/upload/:id/:index', async (request) => {
  const user = currentUser(request);
  const params = request.params as { id?: string; index?: string };
  if (!params.id) throw new HttpError(400, 'Transfert inconnu.');
  const buffer = request.body as Buffer;
  return writeChunk(user.space, params.id, Number(params.index), buffer);
});

app.post('/api/fs/upload/:id/complete', async (request) => {
  const user = currentUser(request);
  const id = (request.params as any)?.id as string;
  const file = await completeUpload(user.space, id);
  addAudit({ space: user.space, uid: user.sub, action: 'upload', path: file.path, detail: String(file.size) });
  return file;
});

app.get('/api/ai/status', async (request) => {
  const user = currentUser(request);
  const cfg = aiConfig();
  return {
    configured: aiReady(),
    consent: aiConsent(user.space),
    provider: cfg.provider || null,
    model: cfg.model || null,
  };
});

app.post('/api/ai/consent', async (request) => {
  const user = currentUser(request);
  const body = (request.body ?? {}) as { allowed?: boolean };
  setAiConsent(user.space, Boolean(body.allowed));
  addAudit({
    space: user.space,
    uid: user.sub,
    action: 'ai_consent',
    detail: body.allowed ? 'allowed' : 'denied',
  });
  return { consent: aiConsent(user.space) };
});

app.post('/api/ai/ask', async (request) => {
  const user = currentUser(request);
  const body = (request.body ?? {}) as { question?: string };
  const question = String(body.question ?? '').trim();
  if (question.length < 2 || question.length > 600) {
    throw new HttpError(400, 'Question trop courte ou trop longue (2 à 600 caractères).');
  }
  const result = await askAi(user.space, question);
  addAudit({
    space: user.space,
    uid: user.sub,
    action: 'ai_ask',
    detail: `${result.mode}: ${question.slice(0, 80)}`,
  });
  return result;
});

app.post('/api/ai/summarize', async (request) => {
  const user = currentUser(request);
  const body = (request.body ?? {}) as { path?: string };
  const rel = String(body.path ?? '');
  if (!rel) throw new HttpError(400, 'Chemin manquant.');
  await resolvePath(rootFor(user.space), rel, { mustExist: true });
  const result = await summarize(user.space, rel);
  addAudit({ space: user.space, uid: user.sub, action: 'ai_summarize', path: rel, detail: result.mode });
  return result;
});

app.get('/api/insights/suggestions', async (request) => {
  const user = currentUser(request);
  return { suggestions: await suggestions(user.space) };
});

app.post('/api/insights/apply', async (request) => {
  const user = currentUser(request);
  const body = (request.body ?? {}) as { id?: string };
  if (!body.id) throw new HttpError(400, 'Suggestion manquante.');
  const result = await applySuggestion(user.space, String(body.id));
  addAudit({
    space: user.space,
    uid: user.sub,
    action: 'suggestion_apply',
    path: result.path,
    detail: result.kind,
  });
  return result;
});

app.post('/api/insights/ignore', async (request) => {
  const user = currentUser(request);
  const body = (request.body ?? {}) as { id?: string };
  if (!body.id) throw new HttpError(400, 'Suggestion manquante.');
  ignoreSuggestion(user.space, String(body.id));
  return { ignored: true };
});

app.get('/api/insights/duplicates', async (request) => {
  const user = currentUser(request);
  return { groups: await findDuplicates(user.space) };
});

app.get('/api/fs/size', async (request) => {
  const user = currentUser(request);
  const rel = String((request.query as any)?.path ?? '');
  return { path: rel, size: await folderSize(user.space, rel) };
});

app.get('/api/audit', async (request) => {
  const user = currentUser(request);
  return { entries: listAudit(user.space, 120) };
});

app.post('/api/trash/purge', async (request) => {
  const user = currentUser(request);
  const body = (request.body ?? {}) as { days?: number };
  const days = Number(body.days ?? 30);
  if (!Number.isFinite(days) || days < 1 || days > 3650) throw new HttpError(400, 'Durée invalide.');
  const result = await purgeTrash(rootFor(user.space), days);
  addAudit({ space: user.space, uid: user.sub, action: 'trash_purge', detail: `${days} jours` });
  return { ...result, days };
});

if (hasWeb) {
  await app.register(fastifyStatic, { root: webDist, prefix: '/' });
}

app.setNotFoundHandler((request, reply) => {
  const url = String(request.raw.url ?? '');
  if (url.startsWith('/api/')) return reply.code(404).send({ error: 'Route inconnue.' });
  if (hasWeb) return reply.sendFile('index.html');
  return reply.code(404).type('text/plain').send('Nexus API — interface non compilée (npm run build).');
});

await app.listen({ port: config.port, host: config.host });

const roots = spaceIds.map((id) => `${id}=${rootFor(id)}`).join(' | ');
app.log.info(`Nexus prêt sur http://localhost:${config.port} — auth=${config.authMode} — ${roots}`);
if (config.authMode === 'dev' && config.sessionSecret === 'dev-secret-change-me') {
  app.log.warn('SESSION_SECRET par défaut : à changer avant toute exposition sur Internet.');
}
if (config.devAutologin) {
  app.log.warn('DEV_AUTOLOGIN actif : connexion sans mot de passe. À réserver aux tests locaux.');
}

if (config.autoIndex) {
  void (async () => {
    for (const space of spaceIds) {
      try {
        await scanSpace(space);
      } catch (error) {
        app.log.warn({ err: error }, `indexation ${space}`);
      }
    }
  })();
}
