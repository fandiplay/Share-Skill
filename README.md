# Share Skill

Komunitas berbagi **skill AI apa saja**. Pengunjung bisa lihat & salin skill di katalog.
User yang **login dengan Google** bisa **upload skill** (ikon, kategori, judul, deskripsi, isi/prompt)
dan menghapus skill miliknya sendiri.

Stack sengaja dibuat ramping: **Node.js >= 22.13 tanpa dependency eksternal** (`node:http` +
`node:sqlite` bawaan Node) dan satu file HTML/CSS/JS di `public/index.html`. Tidak perlu
`npm install`.

## Fitur v1

- Katalog skill dari SQLite (8 skill contoh ter-seed otomatis saat DB pertama dibuat)
- Cari, filter kategori, favorit (localStorage), mode gelap, salin skill
- Login Google OAuth 2.0 (Authorization Code + PKCE, `state` + `nonce`, sesi cookie
  `HttpOnly` + `SameSite=Lax`, token sesi disimpan sebagai hash di SQLite)
- Upload skill khusus user login, tampil dengan nama + avatar pembuat
- Hapus skill sendiri (skill orang lain tidak bisa dihapus)
- Anti-XSS (semua data user di-escape), cek Origin untuk POST/DELETE, batas 20 upload/hari/user

Belum ada (sengaja, biar v1 fokus): edit skill, rating/komentar, moderasi/admin, upload file/gambar.

## 1. Buat kredensial Google OAuth

1. Buka [Google Cloud Console](https://console.cloud.google.com/) → buat/pilih project.
2. **APIs & Services → OAuth consent screen**: isi nama aplikasi "Share Skill", email, simpan.
   Kalau status masih *Testing*, tambahkan email kamu (dan tester lain) di daftar test users,
   atau publish ke *In production* supaya semua orang bisa login.
3. **APIs & Services → Credentials → Create credentials → OAuth client ID**
   - Application type: **Web application**
   - Authorized redirect URIs (tambahkan dua-duanya kalau perlu):
     - `http://localhost:3200/auth/google/callback` (lokal)
     - `https://skill.domainkamu.com/auth/google/callback` (produksi)
4. Salin **Client ID** dan **Client secret**.

## 2. Konfigurasi & jalankan lokal

```bash
cp .env.example .env
# edit .env: isi GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, GOOGLE_REDIRECT_URI
npm start
# buka http://localhost:3200
```

Tanpa `.env` yang terisi, katalog tetap jalan tapi tombol **Masuk** menampilkan pesan
"Google OAuth belum dikonfigurasi" — itu disengaja, bukan bug.

Tes backend:

```bash
npm test
```

## 3. Deploy ke VPS (PM2 + Cloudflare Tunnel)

Pakai port, proses, dan hostname **baru yang belum dipakai** project lain.
Contoh di bawah memakai port `3200` dan hostname `skill.buatkios.biz.id` —
cek dulu keduanya belum dipakai (`ss -tlnp | grep 3200`, cek DNS/tunnel yang ada).

```bash
cd /var/www
git clone https://github.com/fandiplay/Share-Skill.git
cd Share-Skill
cp .env.example .env
nano .env   # PORT=3200, GOOGLE_REDIRECT_URI=https://skill.buatkios.biz.id/auth/google/callback
pm2 start "npm start" --name share-skill
pm2 save
curl http://localhost:3200/healthz
```

Lalu arahkan hostname baru ke `http://localhost:3200` lewat Cloudflare Tunnel
(service/tunnel terpisah dari project lain), dan pastikan redirect URI produksi
sudah didaftarkan di Google Cloud Console **persis sama** dengan `GOOGLE_REDIRECT_URI`.

Update berikutnya:

```bash
cd /var/www/Share-Skill && git pull && pm2 restart share-skill
```

## Data & backup

Semua data ada di satu file SQLite: `data/share-skill.db` (atau sesuai `DB_PATH`).
Backup = salin file itu saat aplikasi berhenti, atau:

```bash
sqlite3 data/share-skill.db ".backup backup-share-skill.db"
```

Jangan commit `.env` dan file `.db` ke GitHub (sudah masuk `.gitignore`).
