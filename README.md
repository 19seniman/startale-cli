# startale.js — CLI Startale App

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
| `gm` | kirim misi harian GM (sekali per hari, `--force` untuk paksa) |
| `auto` | loop: GM harian + pantau poin |
| `missions --auto` | kerjakan misi yang bisa lewat API (GM) |
| `wallet` | alamat tertaut + saldo Soneium (read-only) |
| `liquidity` | posisi likuiditas (read-only) |
| `swap` | penjelasan batasan swap |
| `debug` | tes backend + token |

## Run Script

```bash
node startale.js auto   
```
## Swap interaktif

```bash
node swap.js
```
