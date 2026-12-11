const base = 'http://localhost:8787';
const json = async (r) => ({ status: r.status, body: await r.json().catch(() => null) });

const loginAs = async (space) =>
  (
    await fetch(`${base}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ space, password: process.env[`${space.toUpperCase()}_PASSWORD`] ?? space }),
    })
  ).json();

const papa = await loginAs('papa');
const lucas = await loginAs('lucas');
const H = (token) => ({ Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' });

console.log('sans jeton         ', (await json(await fetch(`${base}/api/fs/list?path=`))).status);
console.log('lucas -> ../papa   ', (await json(await fetch(`${base}/api/fs/list?path=${encodeURIComponent('../papa')}`, { headers: H(lucas.token) }))).status);
console.log('lucas -> fichier papa', (await json(await fetch(`${base}/api/fs/stat?path=${encodeURIComponent('Documents/Architecture-Nexus.md')}`, { headers: H(lucas.token) }))).status);
console.log('lucas -> C:\\Windows ', (await json(await fetch(`${base}/api/fs/list?path=${encodeURIComponent('C:\\Windows')}`, { headers: H(lucas.token) }))).status);
console.log('cle media falsifiee ', (await fetch(`${base}/api/fs/raw?path=LISEZ-MOI.txt&mk=papa.9999999999999.faux`)).status);

const dir = `Verification-${Date.now()}`;
console.log('mkdir              ', (await json(await fetch(`${base}/api/fs/mkdir`, { method: 'POST', headers: H(papa.token), body: JSON.stringify({ path: '', name: dir }) }))).status);

const content = Buffer.from('controle des operations', 'utf8');
const init = await (await fetch(`${base}/api/fs/upload/init`, {
  method: 'POST',
  headers: H(papa.token),
  body: JSON.stringify({ path: dir, name: 'controle.txt', size: content.length }),
})).json();
await fetch(`${base}/api/fs/upload/${init.id}/0`, {
  method: 'PUT',
  headers: { Authorization: `Bearer ${papa.token}`, 'Content-Type': 'application/octet-stream' },
  body: content,
});
const complete = await json(await fetch(`${base}/api/fs/upload/${init.id}/complete`, { method: 'POST', headers: H(papa.token) }));
console.log('upload             ', complete.status, complete.body?.path);

const renamed = await json(await fetch(`${base}/api/fs/rename`, {
  method: 'POST',
  headers: H(papa.token),
  body: JSON.stringify({ path: `${dir}/controle.txt`, name: 'controle-renomme.txt' }),
}));
console.log('rename             ', renamed.status, renamed.body?.path);

const moved = await json(await fetch(`${base}/api/fs/move`, {
  method: 'POST',
  headers: H(papa.token),
  body: JSON.stringify({ path: renamed.body.path, dest: '' }),
}));
console.log('move               ', moved.status, moved.body?.path);

const trashed = await json(await fetch(`${base}/api/fs/trash`, {
  method: 'POST',
  headers: H(papa.token),
  body: JSON.stringify({ paths: [moved.body.path, dir] }),
}));
console.log('trash              ', trashed.status, trashed.body);

const listing = await (await fetch(`${base}/api/fs/list?path=`, { headers: H(papa.token) })).json();
console.log('liste apres        ', listing.entries?.map((e) => e.name));

