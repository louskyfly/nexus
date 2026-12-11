const base = 'http://localhost:8787';
const json = async (response) => ({ status: response.status, body: await response.json().catch(() => null) });

const login = await (await fetch(`${base}/api/auth/login`, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ space: 'papa', password: 'papa' }),
})).json();
const auth = { Authorization: `Bearer ${login.token}` };
const post = (path, body) =>
  fetch(`${base}${path}`, {
    method: 'POST',
    headers: { ...auth, 'Content-Type': 'application/json' },
    body: JSON.stringify(body ?? {}),
  });

const health = await json(await fetch(`${base}/api/health`));
console.log('health', health.body.ai, health.body.ocr);

const status = await json(await fetch(`${base}/api/status`, { headers: auth }));
console.log('status.ai', status.body.ai, 'status.ocr', status.body.ocr);

const suggestions = await json(await fetch(`${base}/api/insights/suggestions`, { headers: auth }));
console.log(
  'suggestions',
  suggestions.body.suggestions?.slice(0, 4).map((item) => `${item.kind} ${item.name} -> ${item.target ?? item.tag}`),
);

const size = await json(await fetch(`${base}/api/fs/size?path=Documents`, { headers: auth }));
console.log('folder size', size.body);

const aiStatus = await json(await fetch(`${base}/api/ai/status`, { headers: auth }));
console.log('ai status', aiStatus.body);

const answer = await json(await post('/api/ai/ask', { question: 'facture EDF septembre' }));
console.log('ai ask', {
  mode: answer.body.mode,
  notice: answer.body.notice,
  sources: answer.body.sources?.map((source) => source.name),
  answer: answer.body.answer?.slice(0, 120),
});

const consent = await json(await post('/api/ai/consent', { allowed: true }));
console.log('consent', consent.body);

const tagSuggestion = suggestions.body.suggestions?.find((item) => item.kind === 'tag');
if (tagSuggestion) {
  const applied = await json(await post('/api/insights/apply', { id: tagSuggestion.id }));
  console.log('apply tag', applied.status, applied.body);
}

const content = Buffer.from(`doublon de test ${Date.now()}`, 'utf8');
const upload = async (name) => {
  const init = await (await post('/api/fs/upload/init', { path: 'Documents', name, size: content.length })).json();
  await fetch(`${base}/api/fs/upload/${init.id}/0`, {
    method: 'PUT',
    headers: { Authorization: `Bearer ${login.token}`, 'Content-Type': 'application/octet-stream' },
    body: content,
  });
  return (await post(`/api/fs/upload/${init.id}/complete`)).json();
};
const first = await upload(`doublon-a-${Date.now()}.txt`);
const second = await upload(`doublon-b-${Date.now()}.txt`);
console.log('uploaded', first.name, second.name);

await post('/api/index/scan');
for (let i = 0; i < 20; i += 1) {
  await new Promise((resolve) => setTimeout(resolve, 300));
  const scan = await json(await fetch(`${base}/api/index/status`, { headers: auth }));
  if (!scan.body.running) break;
}

const duplicates = await json(await fetch(`${base}/api/insights/duplicates`, { headers: auth }));
console.log('duplicates', duplicates.body.groups?.map((group) => group.items.map((item) => item.name)));

await post('/api/fs/trash', { paths: [second.path] });
await post('/api/fs/trash', { paths: [first.path] });

const audit = await json(await fetch(`${base}/api/audit`, { headers: auth }));
console.log('audit', audit.body.entries?.slice(0, 6).map((entry) => entry.action));

const purge = await json(await post('/api/trash/purge', { days: 30 }));
console.log('purge', purge.body);

await post('/api/ai/consent', { allowed: false });
console.log('consentement remis à zéro');
