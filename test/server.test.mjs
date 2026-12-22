import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createApp, hashToken } from '../server.mjs';

let app, base, cookieA, cookieB;

function makeUser(db, sub, email, name) {
  const ts = new Date().toISOString();
  const info = db.prepare(
    'INSERT INTO users (google_sub, email, name, avatar, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)'
  ).run(sub, email, name, '', ts, ts);
  const token = 'test-token-' + sub;
  db.prepare('INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)')
    .run(hashToken(token), Number(info.lastInsertRowid), new Date(Date.now() + 86400e3).toISOString());
  return `session=${token}`;
}

before(async () => {
  app = createApp({ port: 0, dbPath: ':memory:', google: { clientId: '', clientSecret: '', redirectUri: '' } });
  await new Promise((r) => app.server.listen(0, r));
  base = `http://127.0.0.1:${app.server.address().port}`;
  cookieA = makeUser(app.db, 'sub-a', 'a@example.com', 'User A');
  cookieB = makeUser(app.db, 'sub-b', 'b@example.com', 'User B');
});
after(() => { app.server.close(); app.db.close(); });

test('halaman utama dan katalog seed tampil', async () => {
  const home = await (await fetch(base + '/')).text();
  assert.match(home, /Share Skill/);
  assert.match(home, /esc\(s\.title\)/); // judul dari user di-escape, anti-XSS
  const { skills } = await (await fetch(base + '/api/skills')).json();
  assert.equal(skills.length, 8);
});

test('upload tanpa login ditolak 401', async () => {
  const r = await fetch(base + '/api/skills', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ category: 'Coding', title: 'Xyz', description: 'deskripsi cukup', content: 'isi skill cukup panjang' }),
  });
  assert.equal(r.status, 401);
});

test('user login bisa upload, skill tampil dengan author', async () => {
  const r = await fetch(base + '/api/skills', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: cookieA, Origin: base },
    body: JSON.stringify({
      icon: '🤖', category: 'Coding', title: '<script>alert(1)</script>',
      description: 'Skill uji dari user A', content: 'Lakukan [tugas] dengan rapi.',
    }),
  });
  assert.equal(r.status, 201);
  const { skills } = await (await fetch(base + '/api/skills', { headers: { Cookie: cookieA } })).json();
  const mine = skills.find((s) => s.title.includes('script'));
  assert.ok(mine, 'skill baru harus ada di katalog');
  assert.equal(mine.author, 'User A');
  assert.equal(mine.is_mine, 1);
});

test('validasi menolak data terlalu pendek', async () => {
  const r = await fetch(base + '/api/skills', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: cookieA, Origin: base },
    body: JSON.stringify({ category: 'C', title: 'ab', description: 'x', content: 'y' }),
  });
  assert.equal(r.status, 400);
});

test('origin asing ditolak', async () => {
  const r = await fetch(base + '/api/skills', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: cookieA, Origin: 'https://jahat.example' },
    body: JSON.stringify({ category: 'Coding', title: 'Judul valid', description: 'deskripsi valid', content: 'isi skill valid panjang' }),
  });
  assert.equal(r.status, 403);
});

test('hanya pemilik yang bisa hapus skill-nya', async () => {
  const { skills } = await (await fetch(base + '/api/skills')).json();
  const target = skills.find((s) => s.author === 'User A');
  const forbidden = await fetch(`${base}/api/skills/${target.id}`, {
    method: 'DELETE', headers: { Cookie: cookieB, Origin: base },
  });
  assert.equal(forbidden.status, 403);
  const ok = await fetch(`${base}/api/skills/${target.id}`, {
    method: 'DELETE', headers: { Cookie: cookieA, Origin: base },
  });
  assert.equal(ok.status, 200);
});

test('tanpa konfigurasi Google, /auth/google memberi 503 yang jelas', async () => {
  const r = await fetch(base + '/auth/google', { redirect: 'manual' });
  assert.equal(r.status, 503);
  const me = await (await fetch(base + '/api/me')).json();
  assert.equal(me.googleConfigured, false);
  assert.equal(me.user, null);
});

test('logout menghapus sesi', async () => {
  const r = await fetch(base + '/auth/logout', { method: 'POST', headers: { Cookie: cookieB, Origin: base } });
  assert.equal(r.status, 200);
  const me = await (await fetch(base + '/api/me', { headers: { Cookie: cookieB } })).json();
  assert.equal(me.user, null);
});

test('dengan konfigurasi Google, /auth/google redirect pakai PKCE + state', async () => {
  const app2 = createApp({
    port: 0, dbPath: ':memory:',
    google: { clientId: 'dummy-id', clientSecret: 'dummy-secret', redirectUri: 'http://localhost:3200/auth/google/callback' },
  });
  await new Promise((r) => app2.server.listen(0, r));
  try {
    const r = await fetch(`http://127.0.0.1:${app2.server.address().port}/auth/google`, { redirect: 'manual' });
    assert.equal(r.status, 302);
    const loc = new URL(r.headers.get('location'));
    assert.equal(loc.hostname, 'accounts.google.com');
    assert.equal(loc.searchParams.get('code_challenge_method'), 'S256');
    assert.ok(loc.searchParams.get('state'));
    assert.ok(loc.searchParams.get('code_challenge'));
  } finally {
    app2.server.close(); app2.db.close();
  }
});
