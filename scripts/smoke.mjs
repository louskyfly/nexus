const base = process.env.NEXUS_URL ?? 'http://localhost:8787';

const json = async (response) => {
  const text = await response.text();
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
};

const health = await json(await fetch(`${base}/api/health`));
console.log('health', health);

const loginResponse = await fetch(`${base}/api/auth/login`, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ space: 'papa', password: process.env.PAPA_PASSWORD ?? 'papa' }),
});
const login = await json(loginResponse);
if (!login.token) throw new Error(`login: ${JSON.stringify(login)}`);
console.log('login', { space: login.space, name: login.name, token: `${login.token.slice(0, 12)}…` });

const auth = { Authorization: `Bearer ${login.token}` };

const status = await json(await fetch(`${base}/api/status`, { headers: auth }));
console.log('status', {
  nas: status.nas?.online,
  latency: status.nas?.latencyMs,
  free: status.storage?.free,
  indexed: status.counts?.indexed,
  withText: status.counts?.withText,
});

const list = await json(await fetch(`${base}/api/fs/list?path=`, { headers: auth }));
console.log('list', list.entries?.map((entry) => `${entry.isDir ? 'DIR ' : 'FILE'} ${entry.name}`));

const home = await json(await fetch(`${base}/api/home`, { headers: auth }));
console.log('home', { recents: home.recents?.length, favorites: home.favorites?.length, tags: home.tags?.length });

const name = `facture-edf-septembre-2025-${Date.now()}.txt`;
const body = Buffer.from('Facture EDF septembre 2025. Montant 87,42 EUR. Prelevement le 12 octobre.', 'utf8');
const init = await json(
  await fetch(`${base}/api/fs/upload/init`, {
    method: 'POST',
    headers: { ...auth, 'Content-Type': 'application/json' },
    body: JSON.stringify({ path: '', name, size: body.length }),
  }),
);
console.log('upload init', init);
if (!init.id) throw new Error(`init: ${JSON.stringify(init)}`);

const chunk = await fetch(`${base}/api/fs/upload/${init.id}/0`, {
  method: 'PUT',
  headers: { ...auth, 'Content-Type': 'application/octet-stream' },
  body,
});
console.log('chunk', chunk.status, await json(chunk));

const completed = await json(await fetch(`${base}/api/fs/upload/${init.id}/complete`, { method: 'POST', headers: auth }));
console.log('complete', completed);

for (const rel of [completed.path, 'Documents/Architecture-Nexus.md']) {
  await fetch(`${base}/api/fs/open`, {
    method: 'POST',
    headers: { ...auth, 'Content-Type': 'application/json' },
    body: JSON.stringify({ path: rel }),
  });
}

await fetch(`${base}/api/index/scan`, { method: 'POST', headers: auth });

let scan;
for (let i = 0; i < 40; i += 1) {
  await new Promise((resolve) => setTimeout(resolve, 500));
  scan = await json(await fetch(`${base}/api/index/status`, { headers: auth }));
  if (!scan.running) break;
}
console.log('index', { running: scan.running, scanned: scan.scanned, indexed: scan.indexed, extracted: scan.extracted, error: scan.error });

const search = await json(await fetch(`${base}/api/search?q=${encodeURIComponent('facture EDF septembre')}`, { headers: auth }));
console.log('search', {
  total: search.total,
  results: search.results?.map((hit) => ({ name: hit.name, snippet: hit.snippet?.slice(0, 90) })),
});

const download = await fetch(`${base}/api/fs/download?path=${encodeURIComponent(completed.path)}`, { headers: auth });
console.log('download', download.status, download.headers.get('content-type'), (await download.text()).slice(0, 60));

await fetch(`${base}/api/fs/trash`, {
  method: 'POST',
  headers: { ...auth, 'Content-Type': 'application/json' },
  body: JSON.stringify({ paths: [completed.path] }),
});
console.log('nettoyage', 'ok');
