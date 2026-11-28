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
| `gm` | kirim misi harian GM (sekali per hari, `--force` untuk paksa) |
| `auto` | loop: GM harian + pantau poin |
| `missions --auto` | kerjakan misi yang bisa lewat API (GM) |
| `wallet` | alamat tertaut + saldo Soneium (read-only) |
| `liquidity` | posisi likuiditas (read-only) |
| `swap` | penjelasan batasan swap |
| `debug` | tes backend + token |

## GM harian

```bash
node startale.js gm      # kirim sekali, ditandai per tanggal
node startale.js auto    # kirim sekali tiap 24 jam, tepat setelah ganti hari
```

```
mode auto · GM harian (zona UTC+7) · sekali per 24 jam, tepat setelah ganti hari
✔ 21:12:04 · GM terkirim untuk 2026-11-28 (total 4×)
tidur 2 jam 47 menit — GM berikutnya 2026-11-29
```

Script tidak memakai interval tetap: setelah mengirim, dia menghitung sisa waktu sampai
pergantian hari menurut `GM_TZ_OFFSET`, lalu tidur sampai saat itu (+1 menit acak).
Kalau `POLL_SECONDS` diisi selain `86400`, interval itu yang dipakai.

Tanggal mengikuti `GM_TZ_OFFSET` (default 7 = WIB) dan disimpan di `.startale.json`,
jadi tidak dobel walau script dijalankan berkali-kali atau di-restart.

## Wallet tanpa private key

Script **tidak** memakai private key. `wallet` hanya membaca:

- identitas Dynamic dari token (`sub`, `iss`)
- alamat yang kamu isi di `WALLET_ADDRESS`
- saldo native Soneium lewat RPC publik (`eth_getBalance`)

Embedded wallet menyimpan kuncinya di perangkat, jadi backend tidak selalu membagikan alamatnya.
Kalau `GET /user` tidak mengembalikan alamat, isi `WALLET_ADDRESS` manual di `.env`.

## Swap & likuiditas

`swap` **tidak** dieksekusi dari script: server Startale tidak punya endpoint swap, rutenya
on-chain (Uniswap v4 — `poolManager` + Universal Router), dan tanda tangan dibuat signer
embedded wallet di aplikasi. `liquidity` hanya membaca posisi via `GET /liquidity-position`.

## Catatan penting

- Backend `api-app.startale.com` sekarang memakai **token Dynamic**. Token Privy masih diterima
  atau tidak, ditentukan server — `verify` akan menjawabnya.
- Alur **email OTP milik Dynamic** (yang dipakai halaman sign-up) mewajibkan `captchaToken`
  Cloudflare Turnstile, jadi tidak bisa dijalankan dari Node tanpa bantuan browser.
- Kode referral dipasang **setelah** akun terbentuk (`POST /user {code}`), bukan bagian dari login.


## Swap interaktif

```bash
node swap.js
```

```
  pilih pair swap:
   1. ETH  → USDSC
   2. USDSC → ETH

  nomor  : 1
  jumlah ETH: 0.0002

  estimasi 0.330903 USDSC (fee 0.002845)
  minimum  0.324778 USDSC (slippage 1%)
✔ simulasi lolos
  kirim 0.0002 ETH sekarang? (y/n):
```

Batas yang perlu diketahui:

| Hal | Nilai |
|---|---|
| minimal ETH | `0.0001` |
| minimal USDSC | `0.3` |
| nominal ETH | **tetap 0.0002 ETH** (ukuran trade terkunci di program 756-byte) |
| hasil per swap | ±0.3275 USDSC (terukur dari tx nyata, bukan estimasi) |
| USDSC → ETH | belum bisa dari Node (izin Permit2 sekali pakai) |

Tanpa `PRIVATE_KEY`, script hanya menyiapkan + quote + simulasi, tidak mengirim.
