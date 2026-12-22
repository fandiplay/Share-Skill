import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createApp, hashToken } from '../server.mjs';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// PNG 1x1 valid
const PNG_1PX = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8Xw8AAwMCAO+ip1sAAAAASUVORK5CYII=';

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

test('halaman utama tampil, katalog mulai kosong tanpa konten contoh', async () => {
  const home = await (await fetch(base + '/')).text();
  assert.match(home, /Share Skill/);
  assert.match(home, /data-fa="layer-group"/); // logo Font Awesome (SVG tertanam)
  assert.match(home, /esc\(s\.title\)/); // judul dari user di-escape, anti-XSS
  const script = home.match(/<script>([\s\S]*)<\/script>/)[1];
  assert.doesNotThrow(() => new Function(script), 'script frontend harus valid');
  const { skills } = await (await fetch(base + '/api/skills')).json();
  assert.equal(skills.length, 0);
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
      icon: 'fa:robot', category: 'Bisnis', title: '<script>alert(1)</script>',
      description: 'Skill uji dari user A', content: 'Lakukan [tugas] dengan rapi.',
      externalUrl: 'https://example.com/demo', imageData: PNG_1PX,
    }),
  });
  assert.equal(r.status, 201);
  const { skills } = await (await fetch(base + '/api/skills', { headers: { Cookie: cookieA } })).json();
  const mine = skills.find((s) => s.title.includes('script'));
  assert.ok(mine, 'skill baru harus ada di katalog');
  assert.equal(mine.author, 'User A');
  assert.equal(mine.is_mine, 1);
  assert.equal(mine.has_image, 1);
  assert.equal(mine.external_url, 'https://example.com/demo');
  assert.equal(mine.category, 'Bisnis');
  assert.equal(mine.icon, 'fa:robot');
});

test('halaman detail skill punya URL sendiri dan API detail', async () => {
  const { skills } = await (await fetch(base + '/api/skills')).json();
  const target = skills.find((s) => s.author === 'User A');
  const page = await fetch(`${base}/skill/${target.id}`);
  assert.equal(page.status, 200);
  assert.match(await page.text(), /detailView/);
  const detail = await (await fetch(`${base}/api/skills/${target.id}`)).json();
  assert.equal(detail.skill.id, target.id);
  const missing = await fetch(base + '/api/skills/999999');
  assert.equal(missing.status, 404);
});

test('gambar skill bisa diambil, tipe dan ukurannya benar', async () => {
  const { skills } = await (await fetch(base + '/api/skills')).json();
  const target = skills.find((s) => s.has_image === 1);
  const img = await fetch(`${base}/api/skills/${target.id}/image`);
  assert.equal(img.status, 200);
  assert.equal(img.headers.get('content-type'), 'image/png');
  const bytes = Buffer.from(await img.arrayBuffer());
  assert.equal(bytes[0], 0x89); // magic PNG
});

test('gambar di atas 3 MB dan file bukan gambar ditolak', async () => {
  const big = 'data:image/png;base64,' + Buffer.alloc(3 * 1024 * 1024 + 1, 0x89).toString('base64');
  const tooBig = await fetch(base + '/api/skills', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: cookieA, Origin: base },
    body: JSON.stringify({ category: 'Coding', title: 'Gambar gede', description: 'deskripsi valid', content: 'isi skill valid panjang', imageData: big }),
  });
  assert.equal(tooBig.status, 400);
  assert.match((await tooBig.json()).error, /3 MB/);

  const fake = 'data:image/png;base64,' + Buffer.from('ini bukan gambar').toString('base64');
  const notImage = await fetch(base + '/api/skills', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: cookieA, Origin: base },
    body: JSON.stringify({ category: 'Coding', title: 'Gambar palsu', description: 'deskripsi valid', content: 'isi skill valid panjang', imageData: fake }),
  });
  assert.equal(notImage.status, 400);
});

test('link eksternal non-http ditolak', async () => {
  const r = await fetch(base + '/api/skills', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: cookieA, Origin: base },
    body: JSON.stringify({ category: 'Coding', title: 'Link jahat', description: 'deskripsi valid', content: 'isi skill valid panjang', externalUrl: 'javascript:alert(1)' }),
  });
  assert.equal(r.status, 400);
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

test('database lama: konten contoh terhapus, upload user tetap aman', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'share-skill-'));
  const dbPath = path.join(dir, 'lama.db');
  const ts = new Date().toISOString();
  // Buat DB ala versi awal: ada contoh bawaan + satu upload user.
  const app1 = createApp({ port: 0, dbPath, google: { clientId: '', clientSecret: '', redirectUri: '' } });
  app1.db.prepare('INSERT INTO skills (user_id, icon, category, title, description, content, created_at) VALUES (NULL, ?, ?, ?, ?, ?, ?)')
    .run('✍️', 'Konten', 'Copywriter Iklan', 'contoh lama', 'isi contoh lama', ts);
  const u = app1.db.prepare('INSERT INTO users (google_sub, email, name, avatar, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)')
    .run('sub-x', 'x@example.com', 'User X', '', ts, ts);
  app1.db.prepare('INSERT INTO skills (user_id, icon, category, title, description, content, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .run(Number(u.lastInsertRowid), '✨', 'Bisnis', 'Iklan', 'upload user', 'isi upload user', ts);
  app1.db.close();
  // Server start berikutnya harus membersihkan contoh, bukan upload user.
  const app2 = createApp({ port: 0, dbPath, google: { clientId: '', clientSecret: '', redirectUri: '' } });
  const titles = app2.db.prepare('SELECT title FROM skills ORDER BY id').all().map((r) => r.title);
  assert.deepEqual(titles, ['Iklan']);
  app2.db.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

test('ikon postingan wajib Font Awesome dari daftar', async () => {
  for (const icon of ['🤖', 'fa:tidak-ada', '<svg onload=alert(1)>']) {
    const r = await fetch(base + '/api/skills', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookieA, Origin: base },
      body: JSON.stringify({ icon, category: 'Coding', title: 'Ikon salah', description: 'deskripsi valid', content: 'isi skill valid panjang' }),
    });
    assert.equal(r.status, 400, `ikon ${icon} harus ditolak`);
  }
});

test('frontend: pagination 10, kategori bebas, favorit basi dibersihkan', async () => {
  const home = await (await fetch(base + '/')).text();
  assert.match(home, /const PAGE_SIZE = 10/);
  assert.match(home, /pageNext/);
  assert.doesNotMatch(home, /fCategoryNew/); // tidak ada kolom buat kategori baru
  assert.match(home, /<option>Konten<\/option>/); // hanya kategori bawaan
  assert.match(home, /const alive = favs\.filter/); // badge love produk terhapus dibersihkan
  assert.match(home, /POST_ICONS/);
});

test('frontend: ikon postingan dropdown opsi, detail ada tombol bagikan', async () => {
  const home = await (await fetch(base + '/')).text();
  assert.match(home, /<select id="fIcon">/);
  assert.doesNotMatch(home, /iconPick/); // grid ikon yang boros tampilan sudah dibuang
  assert.match(home, /shareDetail/);
  assert.match(home, /navigator\.share/);
});

test('frontend: alert tidak ketutup pop-up upload', async () => {
  const home = await (await fetch(base + '/')).text();
  assert.match(home, /dialog\[open\]/); // toast dipindah ke dalam dialog terbuka
  assert.match(home, /id="uploadError"/); // error juga tampil permanen di dalam form
  assert.match(home, /uploadError\(data\.error/);
});

test('halaman tidak di-cache, versi baru langsung kepakai setelah update', async () => {
  const r = await fetch(base + '/');
  assert.equal(r.headers.get('cache-control'), 'no-store');
});

test('kategori custom ditolak server, hanya bawaan yang diterima', async () => {
  const r = await fetch(base + '/api/skills', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: cookieA, Origin: base },
    body: JSON.stringify({ icon: 'fa:robot', category: 'Kategori Karangan', title: 'Kategori custom', description: 'deskripsi valid', content: 'isi skill valid panjang' }),
  });
  assert.equal(r.status, 400);
  assert.match((await r.json()).error, /bawaan/);
});

test('pemilik bisa edit postingannya, orang lain tidak', async () => {
  const created = await fetch(base + '/api/skills', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: cookieA, Origin: base },
    body: JSON.stringify({
      icon: 'fa:robot', category: 'Bisnis', title: 'Sebelum Edit',
      description: 'Deskripsi sebelum edit', content: 'Isi sebelum edit yang valid',
      imageData: PNG_1PX,
    }),
  });
  assert.equal(created.status, 201);
  const id = (await created.json()).id;
  const payload = {
    icon: 'fa:code', category: 'Coding', title: 'Judul Hasil Edit',
    description: 'Deskripsi hasil edit', content: 'Isi hasil edit yang valid',
    externalUrl: 'https://example.com/edit',
  };
  const unauth = await fetch(`${base}/api/skills/${id}`, {
    method: 'PUT', headers: { 'Content-Type': 'application/json', Origin: base },
    body: JSON.stringify(payload),
  });
  assert.equal(unauth.status, 401);
  const cookieC = makeUser(app.db, 'sub-c', 'c@example.com', 'User C');
  const forbidden = await fetch(`${base}/api/skills/${id}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json', Cookie: cookieC, Origin: base },
    body: JSON.stringify(payload),
  });
  assert.equal(forbidden.status, 403);
  const ok = await fetch(`${base}/api/skills/${id}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json', Cookie: cookieA, Origin: base },
    body: JSON.stringify(payload),
  });
  assert.equal(ok.status, 200);
  const detail = await (await fetch(`${base}/api/skills/${id}`)).json();
  assert.equal(detail.skill.title, 'Judul Hasil Edit');
  assert.equal(detail.skill.category, 'Coding');
  assert.equal(detail.skill.icon, 'fa:code');
  assert.equal(detail.skill.has_image, 1); // gambar lama dipertahankan
  const removed = await fetch(`${base}/api/skills/${id}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json', Cookie: cookieA, Origin: base },
    body: JSON.stringify({ ...payload, removeImage: true }),
  });
  assert.equal(removed.status, 200);
  const after = await (await fetch(`${base}/api/skills/${id}`)).json();
  assert.equal(after.skill.has_image, 0);
});

test('frontend: tombol edit di detail pemilik', async () => {
  const home = await (await fetch(base + '/')).text();
  assert.match(home, /editDetail/);
  assert.match(home, /openEdit/);
  assert.match(home, /method: editingId \? 'PUT' : 'POST'/);
});
