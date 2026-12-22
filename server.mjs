// Share Skill — backend Node.js tanpa dependency eksternal.
// Butuh Node >= 22.13 (node:sqlite). Jalankan: node --experimental-sqlite server.mjs
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';

const ROOT = path.dirname(fileURLToPath(import.meta.url));

// --- .env sederhana (tidak menimpa env yang sudah ada) ---
function loadDotEnv(file = path.join(ROOT, '.env')) {
  try {
    for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
      const m = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/);
      if (m && !(m[1] in process.env)) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '');
    }
  } catch { /* .env memang opsional */ }
}
loadDotEnv();

const SESSION_DAYS = 30;
const MAX_BODY = 64 * 1024;
const UPLOAD_LIMIT_PER_DAY = 20;

const SEED_SKILLS = [
  ['✍️', 'Konten', 'Copywriter Iklan', 'Buat teks iklan singkat yang menjual.', 'Kamu adalah copywriter. Buat 3 variasi iklan untuk [produk] dengan target [audiens]. Sertakan judul, isi, dan ajakan bertindak.'],
  ['📱', 'Konten', 'Ide Konten Sosmed', 'Rencana konten 7 hari yang terarah.', 'Buat kalender konten 7 hari untuk akun [niche]. Tiap hari berisi ide, hook, dan format.'],
  ['📈', 'Bisnis', 'Analis Ide Bisnis', 'Uji kelayakan ide sebelum mulai.', 'Analisis ide bisnis berikut: [ide]. Jelaskan target pasar, risiko, pesaing, dan langkah uji coba termurah.'],
  ['💬', 'Bisnis', 'Balasan Pelanggan', 'Balas chat pelanggan dengan ramah.', 'Balas pesan pelanggan ini dengan sopan, singkat, dan solutif: [pesan].'],
  ['💻', 'Coding', 'Code Reviewer', 'Temukan bug dan saran perbaikan.', 'Tinjau kode berikut. Urutkan temuan dari paling penting dan beri contoh perbaikan: [kode]'],
  ['🌐', 'Coding', 'Pembuat Landing Page', 'Rancang halaman HTML responsif.', 'Buat landing page HTML + CSS responsif untuk [produk], satu file, warna utama [warna].'],
  ['📚', 'Belajar', 'Tutor Pribadi', 'Pahami materi sulit dengan mudah.', 'Ajari saya [topik] dari dasar. Pakai contoh sehari-hari, lalu beri 3 soal latihan.'],
  ['📝', 'Belajar', 'Peringkas Dokumen', 'Ringkas teks panjang jadi poin inti.', 'Ringkas teks berikut menjadi 5 poin utama dan 1 kesimpulan: [teks]'],
];

export function hashToken(token) {
  return crypto.createHash('sha256').update(token).digest('hex');
}
const b64url = (buf) => buf.toString('base64url');
const nowIso = () => new Date().toISOString();

function openDb(dbPath) {
  if (dbPath !== ':memory:') fs.mkdirSync(path.dirname(path.resolve(dbPath)), { recursive: true });
  const db = new DatabaseSync(dbPath);
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA foreign_keys = ON;
    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      google_sub TEXT NOT NULL UNIQUE,
      email TEXT NOT NULL,
      name TEXT NOT NULL DEFAULT '',
      avatar TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS sessions (
      token_hash TEXT PRIMARY KEY,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      expires_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS oauth_states (
      state TEXT PRIMARY KEY,
      code_verifier TEXT NOT NULL,
      nonce TEXT NOT NULL,
      expires_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS skills (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
      icon TEXT NOT NULL DEFAULT '✨',
      category TEXT NOT NULL,
      title TEXT NOT NULL,
      description TEXT NOT NULL,
      content TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_skills_created ON skills(created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_skills_user ON skills(user_id);
  `);
  const count = db.prepare('SELECT COUNT(*) AS n FROM skills').get().n;
  if (count === 0) {
    const ins = db.prepare('INSERT INTO skills (user_id, icon, category, title, description, content, created_at) VALUES (NULL, ?, ?, ?, ?, ?, ?)');
    for (const s of SEED_SKILLS) ins.run(...s, nowIso());
  }
  return db;
}

function parseCookies(req) {
  const out = {};
  for (const part of (req.headers.cookie || '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}

function validateSkill(body) {
  const clean = (v, max) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
  const skill = {
    icon: clean(body.icon, 16) || '✨',
    category: clean(body.category, 30),
    title: clean(body.title, 80),
    description: clean(body.description, 200),
    content: clean(body.content, 10000),
  };
  if (skill.category.length < 2) return { error: 'Kategori minimal 2 karakter.' };
  if (skill.title.length < 3) return { error: 'Judul minimal 3 karakter.' };
  if (skill.description.length < 10) return { error: 'Deskripsi minimal 10 karakter.' };
  if (skill.content.length < 10) return { error: 'Isi skill minimal 10 karakter.' };
  return { skill };
}

export function createApp(options = {}) {
  const port = options.port ?? Number(process.env.PORT || 3200);
  const dbPath = options.dbPath ?? (process.env.DB_PATH || path.join(ROOT, 'data', 'share-skill.db'));
  const google = options.google ?? {
    clientId: process.env.GOOGLE_CLIENT_ID || '',
    clientSecret: process.env.GOOGLE_CLIENT_SECRET || '',
    redirectUri: process.env.GOOGLE_REDIRECT_URI || `http://localhost:${port}/auth/google/callback`,
  };
  const fetchImpl = options.fetchImpl ?? fetch;
  const db = openDb(dbPath);
  const indexHtml = fs.readFileSync(path.join(ROOT, 'public', 'index.html'), 'utf8');
  const googleConfigured = Boolean(google.clientId && google.clientSecret && google.redirectUri);
  const secureCookie = google.redirectUri.startsWith('https://');

  function sendJson(res, status, data) {
    const body = JSON.stringify(data);
    res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end(body);
  }
  function redirect(res, location, extraHeaders = {}) {
    res.writeHead(302, { Location: location, 'Cache-Control': 'no-store', ...extraHeaders });
    res.end();
  }
  function currentUser(req) {
    const token = parseCookies(req).session;
    if (!token) return null;
    const row = db.prepare(`
      SELECT u.id, u.email, u.name, u.avatar FROM sessions s
      JOIN users u ON u.id = s.user_id
      WHERE s.token_hash = ? AND s.expires_at > ?
    `).get(hashToken(token), nowIso());
    return row || null;
  }
  function sessionCookie(token, maxAgeSeconds) {
    const parts = [`session=${encodeURIComponent(token)}`, 'Path=/', 'HttpOnly', 'SameSite=Lax', `Max-Age=${maxAgeSeconds}`];
    if (secureCookie) parts.push('Secure');
    return parts.join('; ');
  }
  // Tolak POST/DELETE dari origin lain (lapis kedua setelah SameSite=Lax).
  function originOk(req) {
    const origin = req.headers.origin;
    if (!origin) return true;
    try { return new URL(origin).host === req.headers.host; } catch { return false; }
  }
  function readJson(req) {
    return new Promise((resolve, reject) => {
      let size = 0; const chunks = [];
      req.on('data', (c) => { size += c.length; if (size > MAX_BODY) { reject(new Error('too-large')); req.destroy(); } else chunks.push(c); });
      req.on('end', () => {
        try { resolve(chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {}); }
        catch { reject(new Error('bad-json')); }
      });
      req.on('error', reject);
    });
  }

  async function handleGoogleCallback(req, res, url) {
    const fail = (msg) => redirect(res, `/?login_error=${encodeURIComponent(msg)}`);
    const code = url.searchParams.get('code');
    const state = url.searchParams.get('state');
    if (!code || !state) return fail('Login Google dibatalkan.');
    const row = db.prepare('SELECT * FROM oauth_states WHERE state = ? AND expires_at > ?').get(state, nowIso());
    db.prepare('DELETE FROM oauth_states WHERE state = ?').run(state); // sekali pakai
    if (!row) return fail('Sesi login kedaluwarsa, coba lagi.');

    const tokenRes = await fetchImpl('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        code, client_id: google.clientId, client_secret: google.clientSecret,
        redirect_uri: google.redirectUri, grant_type: 'authorization_code',
        code_verifier: row.code_verifier,
      }),
    });
    if (!tokenRes.ok) return fail('Google menolak kode login. Cek redirect URI.');
    const tokens = await tokenRes.json();

    const infoRes = await fetchImpl('https://openidconnect.googleapis.com/v1/userinfo', {
      headers: { Authorization: `Bearer ${tokens.access_token}` },
    });
    if (!infoRes.ok) return fail('Gagal membaca profil Google.');
    const profile = await infoRes.json();
    if (!profile.sub || !profile.email || profile.email_verified === false) return fail('Email Google belum terverifikasi.');

    const ts = nowIso();
    db.prepare(`
      INSERT INTO users (google_sub, email, name, avatar, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)
      ON CONFLICT(google_sub) DO UPDATE SET email = excluded.email, name = excluded.name,
        avatar = excluded.avatar, updated_at = excluded.updated_at
    `).run(profile.sub, profile.email, profile.name || profile.email, profile.picture || '', ts, ts);
    const user = db.prepare('SELECT id FROM users WHERE google_sub = ?').get(profile.sub);

    const token = b64url(crypto.randomBytes(32));
    const expires = new Date(Date.now() + SESSION_DAYS * 86400e3).toISOString();
    db.prepare('INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)').run(hashToken(token), user.id, expires);
    return redirect(res, '/?login=success', { 'Set-Cookie': sessionCookie(token, SESSION_DAYS * 86400) });
  }

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'same-origin');
    res.setHeader('Content-Security-Policy',
      "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; " +
      "font-src https://fonts.gstatic.com; img-src 'self' https: data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'self'");
    try {
      if (req.method === 'GET' && (url.pathname === '/' || url.pathname === '/index.html')) {
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-cache' });
        return res.end(indexHtml);
      }
      if (req.method === 'GET' && url.pathname === '/healthz') return sendJson(res, 200, { ok: true, googleConfigured });

      if (req.method === 'GET' && url.pathname === '/api/me') {
        return sendJson(res, 200, { user: currentUser(req), googleConfigured });
      }

      if (req.method === 'GET' && url.pathname === '/api/skills') {
        const me = currentUser(req);
        const rows = db.prepare(`
          SELECT s.id, s.icon, s.category, s.title, s.description, s.content, s.created_at,
                 u.name AS author, u.avatar AS author_avatar,
                 CASE WHEN s.user_id IS NOT NULL AND s.user_id = ? THEN 1 ELSE 0 END AS is_mine
          FROM skills s LEFT JOIN users u ON u.id = s.user_id
          ORDER BY s.id DESC LIMIT 500
        `).all(me?.id ?? -1);
        return sendJson(res, 200, { skills: rows });
      }

      if (req.method === 'POST' && url.pathname === '/api/skills') {
        if (!originOk(req)) return sendJson(res, 403, { error: 'Origin tidak valid.' });
        const me = currentUser(req);
        if (!me) return sendJson(res, 401, { error: 'Login dulu dengan Google untuk upload skill.' });
        let body;
        try { body = await readJson(req); }
        catch (e) { return sendJson(res, e.message === 'too-large' ? 413 : 400, { error: 'Data tidak valid / terlalu besar.' }); }
        const { skill, error } = validateSkill(body || {});
        if (error) return sendJson(res, 400, { error });
        const since = new Date(Date.now() - 86400e3).toISOString();
        const today = db.prepare('SELECT COUNT(*) AS n FROM skills WHERE user_id = ? AND created_at > ?').get(me.id, since).n;
        if (today >= UPLOAD_LIMIT_PER_DAY) return sendJson(res, 429, { error: `Batas ${UPLOAD_LIMIT_PER_DAY} upload per hari tercapai.` });
        const info = db.prepare(
          'INSERT INTO skills (user_id, icon, category, title, description, content, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)'
        ).run(me.id, skill.icon, skill.category, skill.title, skill.description, skill.content, nowIso());
        return sendJson(res, 201, { id: Number(info.lastInsertRowid) });
      }

      const delMatch = url.pathname.match(/^\/api\/skills\/(\d+)$/);
      if (req.method === 'DELETE' && delMatch) {
        if (!originOk(req)) return sendJson(res, 403, { error: 'Origin tidak valid.' });
        const me = currentUser(req);
        if (!me) return sendJson(res, 401, { error: 'Login dulu.' });
        const row = db.prepare('SELECT user_id FROM skills WHERE id = ?').get(Number(delMatch[1]));
        if (!row) return sendJson(res, 404, { error: 'Skill tidak ditemukan.' });
        if (row.user_id !== me.id) return sendJson(res, 403, { error: 'Ini bukan skill kamu.' });
        db.prepare('DELETE FROM skills WHERE id = ?').run(Number(delMatch[1]));
        return sendJson(res, 200, { ok: true });
      }

      if (req.method === 'GET' && url.pathname === '/auth/google') {
        if (!googleConfigured) {
          res.writeHead(503, { 'Content-Type': 'text/plain; charset=utf-8' });
          return res.end('Google OAuth belum dikonfigurasi. Isi GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, GOOGLE_REDIRECT_URI di .env (lihat README).');
        }
        const state = b64url(crypto.randomBytes(24));
        const verifier = b64url(crypto.randomBytes(32));
        const challenge = b64url(crypto.createHash('sha256').update(verifier).digest());
        const nonce = b64url(crypto.randomBytes(16));
        db.prepare('INSERT INTO oauth_states (state, code_verifier, nonce, expires_at) VALUES (?, ?, ?, ?)')
          .run(state, verifier, nonce, new Date(Date.now() + 10 * 60e3).toISOString());
        const authUrl = new URL('https://accounts.google.com/o/oauth2/v2/auth');
        authUrl.search = new URLSearchParams({
          client_id: google.clientId, redirect_uri: google.redirectUri, response_type: 'code',
          scope: 'openid email profile', state, nonce,
          code_challenge: challenge, code_challenge_method: 'S256', prompt: 'select_account',
        }).toString();
        return redirect(res, authUrl.toString());
      }

      if (req.method === 'GET' && url.pathname === '/auth/google/callback') {
        if (!googleConfigured) return redirect(res, '/?login_error=' + encodeURIComponent('Google OAuth belum dikonfigurasi.'));
        return await handleGoogleCallback(req, res, url);
      }

      if (req.method === 'POST' && url.pathname === '/auth/logout') {
        if (!originOk(req)) return sendJson(res, 403, { error: 'Origin tidak valid.' });
        const token = parseCookies(req).session;
        if (token) db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(hashToken(token));
        res.setHeader('Set-Cookie', sessionCookie('', 0));
        return sendJson(res, 200, { ok: true });
      }

      return sendJson(res, 404, { error: 'Tidak ditemukan.' });
    } catch (err) {
      console.error(err);
      if (!res.headersSent) sendJson(res, 500, { error: 'Terjadi kesalahan di server.' });
    }
  });

  return { server, db, port, googleConfigured };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { server, port, googleConfigured } = createApp();
  server.listen(port, () => {
    console.log(`Share Skill jalan di http://localhost:${port}`);
    if (!googleConfigured) console.log('PERINGATAN: Google OAuth belum dikonfigurasi, tombol Masuk belum bisa dipakai. Lihat README.');
  });
}
