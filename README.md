# Share Skill

Komunitas berbagi **skill AI apa saja**. Pengunjung bisa lihat & salin skill di katalog.
User yang **login dengan Google** bisa **upload skill** (ikon, kategori, judul, deskripsi, isi/prompt)
dan menghapus skill miliknya sendiri.

Dibuat ramping biar bisa dites dari HP: **Node.js >= 22.13 tanpa dependency eksternal**
(`node:http` + `node:sqlite` bawaan Node) dan satu file HTML/CSS/JS di `public/index.html`.
Tidak perlu `npm install`, tidak perlu server/VPS buat nyoba.

## Tes cepat di Termux (Android)

### 1. Install bahan

```bash
pkg update && pkg upgrade
pkg install nodejs git nano
node -v   # harus v22.13 atau lebih baru
```

### 2. Clone & jalankan

```bash
git clone https://github.com/fandiplay/Share-Skill.git
cd Share-Skill
npm start
```

Kalau muncul `Share Skill jalan di http://localhost:3200`, buka alamat itu di browser HP
(Chrome dll): **http://localhost:3200**

Katalog mulai kosong (tidak ada konten contoh bawaan). Tombol masuk (ikon panah)
akan bilang "Google OAuth belum dikonfigurasi" — itu normal, lanjut ke langkah
berikutnya buat mengaktifkan login + upload.

Berhentikan server: tekan `Ctrl+C` di Termux.

### 3. Aktifkan login Google

Login butuh kredensial OAuth punya kamu sendiri (gratis):

1. Buka [Google Cloud Console](https://console.cloud.google.com/) → buat/pilih project.
2. **APIs & Services → OAuth consent screen**: isi nama aplikasi "Share Skill" dan email, simpan.
   Kalau statusnya masih *Testing*, tambahkan email Google kamu di daftar **Test users**
   (kalau tidak, login ditolak `access_denied`).
3. **APIs & Services → Credentials → Create credentials → OAuth client ID**
   - Application type: **Web application**
   - Authorized redirect URIs, isi persis:
     `http://localhost:3200/auth/google/callback`
4. Salin **Client ID** dan **Client secret**-nya.

Lalu di Termux, buat file `.env`:

```bash
cp .env.example .env
nano .env
```

Isi tiga baris ini (yang lain biarkan):

```ini
GOOGLE_CLIENT_ID=client-id-kamu.apps.googleusercontent.com
GOOGLE_CLIENT_SECRET=client-secret-kamu
GOOGLE_REDIRECT_URI=http://localhost:3200/auth/google/callback
```

Simpan di nano: `Ctrl+O`, Enter, lalu `Ctrl+X`. Jalankan lagi:

```bash
npm start
```

Buka http://localhost:3200 → tombol masuk (ikon panah) → login Google → tombol upload
(ikon awan) sekarang bisa dipakai buat publikasikan skill kamu. Form upload bisa
sekalian pasang **gambar (maks 3 MB)** dan **link eksternal** opsional. Klik
**Lihat Skill** di katalog buat membuka halaman detail skill itu sendiri.

> `.env` berisi secret. Jangan commit ke GitHub, jangan kirim ke siapa pun.
> File itu sudah masuk `.gitignore`, jadi aman dari `git add .` biasa.

### 4. Tes backend (opsional)

```bash
npm test
```

Hasil yang benar: `pass 22`, `fail 0`.

## Update ke versi terbaru

```bash
cd Share-Skill
git pull
npm start
```

Data kamu (user, sesi, skill) tersimpan di `data/share-skill.db` dan tidak ikut tertimpa update.
Konten contoh bawaan versi awal (kalau database kamu dari versi lama) otomatis terhapus
saat server start; skill upload kamu tidak disentuh.
Mau reset total seperti baru? Hapus file itu saat server mati: `rm data/share-skill.db`.

## Masalah umum di Termux

- **`node:sqlite` / `DatabaseSync` error** — Node kamu terlalu lama. `pkg upgrade nodejs`,
  cek `node -v` minimal v22.13.
- **Port 3200 sudah dipakai** (`EADDRINUSE`) — server lama masih jalan. Tutup sesi Termux-nya,
  atau ganti `PORT` di `.env` (misal `3201`) **dan** sesuaikan redirect URI di `.env` +
  Google Cloud Console.
- **Server mati saat pindah aplikasi** — Android membunuh proses background. Jalankan
  `termux-wake-lock` sebelum `npm start`, dan jangan swipe Termux dari recent apps.
  Selesai tes: `termux-wake-unlock`.
- **`redirect_uri_mismatch` saat login** — redirect URI di Google Cloud Console tidak persis
  sama dengan `GOOGLE_REDIRECT_URI` di `.env`. Samakan huruf per huruf, termasuk `http://`
  dan port-nya.
- **`access_denied` saat login** — OAuth consent screen masih *Testing* dan email kamu belum
  masuk daftar Test users.
- **Halaman tidak bisa dibuka dari HP lain** — memang begitu: `localhost` hanya untuk HP itu
  sendiri. Ini mode tes lokal, bukan hosting publik.

## Fitur v1

- Katalog skill dari SQLite, mulai kosong tanpa konten contoh
- Halaman detail per skill di `/skill/<id>` (bisa dibagikan link-nya)
- Upload gambar skill maks 3 MB (JPG/PNG/WebP/GIF, tersimpan di SQLite)
- Link eksternal opsional dari kreator (demo/repo/dokumentasi) di halaman detail
- Cari, filter kategori, favorit (localStorage), mode gelap, salin skill
- Katalog maks 10 skill per halaman, ada tombol Prev/Next
- Kategori hanya bisa dipilih dari bawaan (Konten, Bisnis, Coding, Belajar), tidak bisa buat kategori baru
- Ikon postingan wajib Font Awesome (dipilih dari dropdown opsi saat upload)
- Tombol Bagikan di halaman detail (share bawaan HP, atau salin link)
- Login Google OAuth 2.0 (Authorization Code + PKCE, `state` + `nonce`, sesi cookie
  `HttpOnly` + `SameSite=Lax`, token sesi disimpan sebagai hash di SQLite)
- Upload skill khusus user login, tampil dengan nama + avatar pembuat
- Edit & hapus skill sendiri dari halaman detail (skill orang lain tidak bisa diubah/dihapus)
- Anti-XSS (semua data user di-escape), cek Origin untuk POST/DELETE, batas 20 upload/hari/user

Belum ada (sengaja, biar v1 fokus): rating/komentar, moderasi/admin.

## Struktur

```text
server.mjs            backend: API, Google OAuth, SQLite
public/index.html     frontend satu file (HTML + CSS + JS)
test/server.test.mjs  tes backend (node --test)
.env.example          contoh konfigurasi
data/                 database SQLite dibuat otomatis di sini
```

Jalan juga di PC/laptop dengan cara yang sama: install Node.js >= 22.13, clone, `npm start`,
buka http://localhost:3200.
