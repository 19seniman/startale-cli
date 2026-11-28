# startale.js — CLI Startale App

Login Startale App tidak memakai email + password. Dua jalur yang bisa dipakai script:
**kode OTP ke email** (Privy passwordless) atau **access token Dynamic** yang ditempel dari browser.
Setelah masuk, script menyimpan token dan mencetaknya siap-tempel ke `.env`.

```
┌──────────────────────────────────────────────┐
│  S T A R T A L E  app companion              │
│  project  Startale · app.startale.com        │
│  author   19Seniman                          │
│  build    v1.0.0                             │
└──────────────────────────────────────────────┘
```

## Instalasi

```bash
git clone https://github.com/19seniman/startale-cli.git
cd startale-cli
npm install
nano .env
```

## Login

```bash
node startale.js login
```

Script mengirim kode ke email (`EMAIL` di `.env` atau diketik saat diminta), kamu tempel kodenya,
lalu script menyimpan token ke `.startale.json` (mode 600) dan mencetak blok `.env`.

Kalau ingin memakai token dari browser:

```bash
node startale.js token eyJhbGciOi...
```

Ambil dari **F12 → Application → Local Storage → `https://app.startale.com`**, cari nilai JWT
milik Dynamic (diawali `eyJ`). Tempel apa adanya.

## Perintah

| Perintah | Fungsi |
|---|---|
| `login` | email + kode OTP |
| `token <jwt>` | pakai access token Dynamic |
| `whoami` | isi token (issuer, subject, kedaluwarsa) |
| `verify` | uji token ke backend |
| `points` | poin akun |
| `missions` | daftar misi |
| `referral <KODE>` | pasang kode undangan, mis. `AGEFWD37` |
| `debug` | tes backend + token |

## Catatan penting

- Backend `api-app.startale.com` sekarang memakai **token Dynamic**. Token Privy masih diterima
  atau tidak, ditentukan server — `verify` akan menjawabnya.
- Alur **email OTP milik Dynamic** (yang dipakai halaman sign-up) mewajibkan `captchaToken`
  Cloudflare Turnstile, jadi tidak bisa dijalankan dari Node tanpa bantuan browser.
- Kode referral dipasang **setelah** akun terbentuk (`POST /user {code}`), bukan bagian dari login.
