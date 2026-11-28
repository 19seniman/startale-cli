#!/usr/bin/env node
/**
 * startale.js — CLI Startale App (app.startale.com)
 * author 19Seniman
 *
 * Login: email + kode OTP (Privy passwordless) atau tempel access token Dynamic.
 * Token disimpan lokal dan dicetak siap-paste ke .env.
 */
import 'dotenv/config';
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline/promises';
import { fileURLToPath } from 'node:url';

const VERSION = '1.5.0';
const QUIET = process.argv.includes('--quiet') || process.argv.includes('-q');
const JSON_OUT = process.argv.includes('--json');
const NO_COLOR = !!process.env.NO_COLOR || !process.stdout.isTTY;
const C = (code) => (s) => (NO_COLOR ? String(s) : `\u001b[${code}m${s}\u001b[0m`);
const dim = C('2'), bold = C('1'), cyan = C('36'), green = C('32'), yellow = C('33'), red = C('31');

// ─────────────────────────────────────── banner ───────────────────────────────────────
function banner() {
  if (QUIET || !process.stdout.isTTY || JSON_OUT) return;
  const w = 46;
  const line = (l, r) => dim(l + '─'.repeat(w) + r);
  const row = (a, b) => dim('│') + ' ' + bold(a.padEnd(9)) + ' ' + b.padEnd(w - 11) + dim('│');
  console.log('');
  console.log(line('┌', '┐'));
  console.log(dim('│') + ' ' + cyan(bold('S T A R T A L E')) + dim('  app companion'.padEnd(w - 19)) + dim('│'));
  console.log(row('project', 'Startale · app.startale.com'));
  console.log(row('author', '19Seniman'));
  console.log(row('build', `v${VERSION}`));
  console.log(line('└', '┘'));
  console.log('');
}

// ─────────────────────────────────────── config ───────────────────────────────────────
const BASE_DIR = path.dirname(fileURLToPath(import.meta.url));
const ENV = {
  API_URL: (process.env.API_URL || 'https://api-app.startale.com/api/v1').replace(/\/+$/, ''),
  PRIVY_URL: process.env.PRIVY_URL || 'https://auth.privy.io/api/v1',
  PRIVY_APP_ID: process.env.PRIVY_APP_ID || 'cmd47wwxp00rtl20myv7bqj6v',
  ORIGIN: process.env.ORIGIN || 'https://app.startale.com',
  EMAIL: (process.env.EMAIL || '').trim(),
  TOKEN: (process.env.TOKEN || '').trim(),
  REFERRAL_CODE: (process.env.REFERRAL_CODE || '').trim(),
  GM_TZ_OFFSET: Number(process.env.GM_TZ_OFFSET ?? 0),   // jam offset dari UTC (0 = UTC, 7 = WIB)
  WALLET_ADDRESS: (process.env.WALLET_ADDRESS || '').trim(),
  PRIVATE_KEY: (process.env.PRIVATE_KEY || '').trim(),
  SONEIUM_RPC: process.env.SONEIUM_RPC || 'https://rpc.soneium.org',
  POLL_SECONDS: Number(process.env.POLL_SECONDS || 86400),
  MAX_ROUNDS: Number(process.env.MAX_ROUNDS || 0),
  STATE_FILE: process.env.STATE_FILE || '.startale.json',
};

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

// ─────────────────────────────────────── util ───────────────────────────────────────
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const ok = (m) => console.log(`${green('✔')} ${m}`);
const warn = (m) => console.log(`${yellow('!')} ${m}`);
const fail = (m) => console.log(`${red('✖')} ${m}`);
const info = (m) => console.log(`${cyan('·')} ${m}`);

function table(headers, rows, align = []) {
  const widths = headers.map((h, i) => Math.max(String(h).length, ...rows.map((r) => String(r[i] ?? '').length)));
  console.log(headers.map((h, i) => bold(String(h).padEnd(widths[i]))).join('  '));
  console.log(dim(widths.map((w) => '─'.repeat(w)).join('  ')));
  for (const r of rows) {
    console.log(r.map((c, i) => {
      const s = String(c ?? '');
      return align[i] === 'r' ? s.padStart(widths[i]) : s.padEnd(widths[i]);
    }).join('  '));
  }
}

class ApiError extends Error {
  constructor(status, code, body) {
    super(code || `http_${status}`);
    this.status = status;
    this.code = code || `http_${status}`;
    this.body = body;
  }
}

async function http(url, { method = 'GET', headers = {}, body, timeout = 30_000 } = {}) {
  const res = await fetch(url, {
    method,
    headers: { accept: 'application/json', ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(timeout),
  });
  const text = await res.text();
  let json = null;
  try { json = text ? JSON.parse(text) : null; } catch { /* bukan json */ }
  return { status: res.status, json, text };
}

// ─────────────────────────────────────── state ───────────────────────────────────────
const statePath = path.isAbsolute(ENV.STATE_FILE) ? ENV.STATE_FILE : path.join(BASE_DIR, ENV.STATE_FILE);

function loadState() {
  try { return JSON.parse(fs.readFileSync(statePath, 'utf8')); } catch { return {}; }
}
function saveState(patch) {
  const next = { ...loadState(), ...patch, savedAt: new Date().toISOString() };
  try { fs.writeFileSync(statePath, JSON.stringify(next, null, 2), { mode: 0o600 }); } catch (e) {
    warn(`gagal menyimpan state: ${e.message}`);
  }
  return next;
}

/** token JWT: ambil payload tanpa verifikasi tanda tangan (hanya untuk dibaca) */
function jwtPayload(token) {
  try {
    const part = String(token).split('.')[1];
    return JSON.parse(Buffer.from(part, 'base64url').toString('utf8'));
  } catch { return null; }
}

function tokenKind(token) {
  const p = jwtPayload(token);
  if (!p) return 'unknown';
  const iss = String(p.iss || '');
  if (iss.includes('privy')) return 'privy';
  if (iss.includes('dynamic')) return 'dynamic';
  return 'unknown';
}

const activeToken = () => loadState().token || ENV.TOKEN || '';

function tokenDaysLeft(token) {
  const p = jwtPayload(token);
  if (!p?.exp) return null;
  return Math.round((p.exp * 1000 - Date.now()) / 86_400_000);
}

// ─────────────────────────────────────── auth: privy email otp ───────────────────────────────────────
const privyHeaders = () => ({
  'content-type': 'application/json',
  'privy-app-id': ENV.PRIVY_APP_ID,
  origin: ENV.ORIGIN,
  referer: ENV.ORIGIN + '/',
  'user-agent': UA,
});

async function otpInit(email) {
  const r = await http(`${ENV.PRIVY_URL}/passwordless/init`, {
    method: 'POST',
    headers: privyHeaders(),
    body: { email },
  });
  if (r.status !== 200) {
    throw new ApiError(r.status, r.json?.code || r.json?.error || 'otp_init_failed', r.json || r.text);
  }
  return r.json;
}

async function otpAuthenticate(email, code) {
  const attempt = async (body) => {
    const r = await http(`${ENV.PRIVY_URL}/passwordless/authenticate`, {
      method: 'POST',
      headers: privyHeaders(),
      body,
    });
    return r;
  };

  // enum Privy: 'no-signup' | 'login-or-sign-up' (bukan 'login-or-signup').
  // Kalau enum-nya berubah lagi, ulangi sekali tanpa `mode`.
  let r = await attempt({ email, code, mode: 'login-or-sign-up' });
  if (r.status === 400 && /`mode`/.test(String(r.text))) {
    r = await attempt({ email, code });
  }
  if (r.status !== 200) {
    throw new ApiError(r.status, r.json?.code || r.json?.error || 'otp_verify_failed', r.json || r.text);
  }
  return r.json;
}

// ─────────────────────────────────────── auth: dynamic token ───────────────────────────────────────
function useToken(token) {
  const p = jwtPayload(token);
  saveState({ token, tokenKind: p?.iss?.includes('privy') ? 'privy' : 'dynamic', email: ENV.EMAIL || undefined });
  return p;
}

// ─────────────────────────────────────── backend ───────────────────────────────────────
async function api(method, route, body) {
  const token = loadState().token || ENV.TOKEN;
  if (!token) throw new ApiError(0, 'no_token', null);
  const r = await http(ENV.API_URL + route, {
    method,
    headers: {
      'content-type': 'application/json',
      authorization: `Bearer ${token}`,
      origin: ENV.ORIGIN,
      referer: ENV.ORIGIN + '/',
      'user-agent': UA,
    },
    body,
  });
  if (r.status >= 400) {
    throw new ApiError(r.status, r.json?.error?.code || r.json?.error || `http_${r.status}`, r.json || r.text);
  }
  return r.json;
}

/** uji token ke backend tanpa mengubah apa pun (GET) */
async function probeBackend(token) {
  const r = await http(ENV.API_URL + '/points', {
    headers: {
      authorization: `Bearer ${token}`,
      origin: ENV.ORIGIN,
      referer: ENV.ORIGIN + '/',
      'user-agent': UA,
    },
  });
  return { status: r.status, json: r.json, text: r.text };
}

// ─────────────────────────────────────── misi harian ───────────────────────────────────────
/** tanggal "hari ini" menurut offset zona waktu, dipakai supaya GM tidak dobel */
function dayKey(offsetHours = 0, ts = Date.now()) {
  const d = new Date(ts + offsetHours * 3600_000);
  return d.toISOString().slice(0, 10);
}

/** sisa waktu sampai pergantian hari berikutnya (menurut GM_TZ_OFFSET) */
function msUntilNextDay(offsetHours = 0) {
  const now = Date.now() + offsetHours * 3600_000;
  const next = Math.floor(now / 86_400_000) * 86_400_000 + 86_400_000;
  return next - now;
}

function gmStatus() {
  const st = loadState();
  const today = dayKey(ENV.GM_TZ_OFFSET);
  return { today, last: st.lastGmDay || '', done: st.lastGmDay === today, count: st.gmCount || 0 };
}

async function sendGm() {
  try {
    const res = await api('POST', '/mission/daily-gm/progress');
    const st = loadState();
    saveState({ lastGmDay: dayKey(ENV.GM_TZ_OFFSET), gmCount: (st.gmCount || 0) + 1, lastGmAt: new Date().toISOString() });
    return { ...res, already: false };
  } catch (e) {
    const msg = String(e.message || '') + JSON.stringify(e.body || {});
    if (/already\s*progress|already\s*completed|already\s*checked/i.test(msg)) {
      // server bilang sudah hari ini → samakan state lokal supaya tidak diulang
      const st = loadState();
      saveState({ lastGmDay: dayKey(ENV.GM_TZ_OFFSET), gmCount: st.gmCount || 0, lastGmAt: new Date().toISOString() });
      return { already: true };
    }
    throw e;
  }
}

// ─────────────────────────────────────── wallet (tanpa private key) ───────────────────────────────────────
const EVM_ADDR = /^0x[0-9a-fA-F]{40}$/;

/** token Soneium — alamat & decimals sudah diverifikasi lewat eth_call (symbol/decimals) */
const TOKENS = {
  'USDC':   { address: '0xbA9986D2381edf1DA03B0B9c1f8b00dc4AacC369', symbol: 'USDC.e', decimals: 6 },
  'USDC.E': { address: '0xbA9986D2381edf1DA03B0B9c1f8b00dc4AacC369', symbol: 'USDC.e', decimals: 6 },
  'USDSC':  { address: '0x3f99231dD03a9F0E7e3421c92B7b90fbe012985a', symbol: 'USDSC', decimals: 6 },
  'WETH':   { address: '0x4200000000000000000000000000000000000006', symbol: 'WETH', decimals: 18 },
  'ETH':    { native: true, symbol: 'ETH', decimals: 18 },
};

async function balanceText(tok) {
  if (!EVM_ADDR.test(ENV.WALLET_ADDRESS)) return '-';
  if (tok.native) {
    const bal = await nativeBalance(ENV.SONEIUM_RPC, ENV.WALLET_ADDRESS);
    return `${bal.toFixed(6)} ${tok.symbol}`;
  }
  const wei = await erc20Balance(ENV.SONEIUM_RPC, tok.address, ENV.WALLET_ADDRESS);
  return `${fmtUnits(wei, tok.decimals)} ${tok.symbol}`;
}

const tokenOf = (sym) => TOKENS[String(sym || '').toUpperCase().replace('.', '.')] || null;

async function erc20Balance(rpc, token, holder) {
  const data = '0x70a08231' + holder.toLowerCase().replace(/^0x/, '').padStart(64, '0');
  const r = await http(rpc, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: { jsonrpc: '2.0', id: 1, method: 'eth_call', params: [{ to: token, data }, 'latest'] },
  });
  const hex = r.json?.result;
  if (!hex || hex === '0x') return 0n;
  return BigInt(hex);
}

const fmtUnits = (wei, decimals) => {
  const base = 10n ** BigInt(decimals);
  const i = wei / base;
  const f = (wei % base).toString().padStart(decimals, '0').slice(0, 4).replace(/0+$/, '');
  return i.toString() + (f ? '.' + f : '');
};

/** cari alamat EVM di mana pun dalam payload */
function deepAddress(obj, depth = 0) {
  if (!obj || typeof obj !== 'object' || depth > 4) return '';
  for (const [k, v] of Object.entries(obj)) {
    if (typeof v === 'string' && EVM_ADDR.test(v) && /wallet|address|account|eoa|smart/i.test(k)) return v;
  }
  for (const v of Object.values(obj)) {
    if (v && typeof v === 'object') {
      const hit = deepAddress(v, depth + 1);
      if (hit) return hit;
    }
  }
  return '';
}

/** saldo native on-chain lewat RPC publik — read-only, tidak perlu kunci */
async function nativeBalance(rpc, address) {
  const r = await http(rpc, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: { jsonrpc: '2.0', id: 1, method: 'eth_getBalance', params: [address, 'latest'] },
  });
  const hex = r.json?.result;
  if (!hex) throw new Error(r.json?.error?.message || 'gagal membaca saldo');
  const wei = BigInt(hex);
  return Number(wei) / 1e18;
}


// ───────────────────────────── swap (router Startale · VM program) ─────────────────────────────
const ROUTER = '0x206D7FBBD740780D7eFf488D40744276e8dAf077';
const SWAP_LOGIC = '0xacad7a6ecb6a62bd7f61baab28ac35f4293ab475';
const NATIVE = '0xeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee';
const SWAP_FEE_BPS = 86; // 0.86% — dari 5 sampel tx (field fee program)

/** program ETH→USDSC yang sudah terbukti (358 byte) — dari tx 0xf328c833… */
const TEMPLATE_ETH_TO_USDSC = '0b000000f3003f99231dd03a9f0e7e3421c92b7b90fbe012985a01eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeffffffffffffffffffffffffffffffffffffffffffffffffffff4a19df0b800006ffffffff039099f8b695249baa9a7efde5d3f84197820fcdbbffffffff13360e68faccca8ca495c1b759fd9eee466db9fb323f99231dd03a9f0e7e3421c92b7b90fbe012985aba9986d2381edf1da03b0b9c1f8b00dc4aacc369000000000001f023529cb21581d8460539781849b756f4698800ffffffffff00420000000000000000000000000000000000000607ffffffff00eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee143f99231dd03a9f0e7e3421c92b7b90fbe012985a0000000000000000000000000000000000000000000000000000000000000b00000000660d3f99231dd03a9f0e7e3421c92b7b90fbe012985a000000000000000000000000000000000000000000000000000000000005020b';

const SEL_SWAP = '0xa5d4096b';
const ERR_INSUFFICIENT = '0x8abc297b';

const hex32 = (v) => BigInt(v).toString(16).padStart(64, '0');

/** patch field di program: out (3 byte, -3) dan fee (2 byte, @299) */
function patchProgram(templateHex, outAmount, feeAmount) {
  const b = Buffer.from(templateHex, 'hex');
  b.writeUIntBE(Number(outAmount), b.length - 3, 3);
  b.writeUIntBE(Math.min(0xffff, Number(feeAmount)), 299, 2);
  return b;
}

function encodeSwap({ maxIn, minOut, program }) {
  const tail = Buffer.from(program).toString('hex');
  const padded = tail.padEnd(Math.ceil(tail.length / 64) * 64, '0');
  return SEL_SWAP
    + SWAP_LOGIC.slice(2).padStart(64, '0')
    + NATIVE.slice(2).padStart(64, '0')
    + TOKENS.USDSC.address.slice(2).toLowerCase().padStart(64, '0')
    + hex32(maxIn)
    + hex32(minOut)
    + hex32(192)
    + hex32(program.length)
    + padded;
}

async function ethCall({ from, to, data, value = 0 }) {
  const r = await http(ENV.SONEIUM_RPC, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: { jsonrpc: '2.0', id: 1, method: 'eth_call', params: [{ from, to, data, value: '0x' + BigInt(value).toString(16) }, 'latest'] },
  });
  return r.json;
}

/** quote pakai revert-oracle: minta output mustahil, router menyebut yang tersedia */
async function quoteEthToUsdsc(amountWei, from) {
  const prog = patchProgram(TEMPLATE_ETH_TO_USDSC, 0xffffff, 0);
  const data = encodeSwap({ maxIn: amountWei, minOut: 0xffffff, program: prog });
  const r = await ethCall({ from, to: ROUTER, data, value: amountWei });
  if (r?.result) return { gross: null, note: 'simulasi lolos tanpa revert' };
  const err = r?.error?.data || '';
  if (String(err).startsWith(ERR_INSUFFICIENT)) {
    const h = err.slice(10);
    const requested = BigInt('0x' + h.slice(64, 128));
    const available = BigInt('0x' + h.slice(128, 192));
    return { gross: available, requested, note: 'revert-oracle' };
  }
  throw new Error(`quote gagal: ${JSON.stringify(r?.error?.message || r).slice(0, 120)}`);
}

// ─────────────────────────────────────── commands ───────────────────────────────────────
const cmds = {
  async login() {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
    try {
      const email = ENV.EMAIL || (await rl.question('email       : ')).trim();
      if (!email) return warn('email kosong');
      await otpInit(email);
      ok(`kode OTP dikirim ke ${bold(email)} ${dim('(berlaku beberapa menit)')}`);
      info('cek inbox/spam, lalu tempel kodenya di bawah');
      const code = (await rl.question('kode OTP    : ')).trim();
      if (!code) return warn('kode kosong');

      const res = await otpAuthenticate(email, code);
      // token Privy TIDAK disimpan sebagai token aktif: backend Startale menolaknya.
      // Disimpan terpisah supaya tidak menimpa token Dynamic yang sudah bekerja.
      saveState({
        email,
        privyToken: res.token,
        refreshToken: res.refresh_token,
        privyUserId: res.user?.id,
        privySavedAt: new Date().toISOString(),
      });
      ok(`login berhasil · privy user ${dim(String(res.user?.id || '-').slice(0, 12))}`);
      console.log('');
      const probe = await probeBackend(res.token);
      if (probe.status === 200) {
        ok(`token diterima backend (GET /points ${probe.status})`);
      } else {
        const why = typeof probe.json === 'object' && probe.json ? JSON.stringify(probe.json) : String(probe.text || '').slice(0, 160);
        warn(`backend menolak token Privy (${probe.status}) · ${why}`);
        console.log(dim('  backend Startale sekarang memakai token Dynamic; jalankan:'));
        console.log(dim('  node startale.js token <ACCESS_TOKEN_DYNAMIC>'));
      }
      printEnv();
      console.log('');
      warn('token Privy di atas TIDAK dipakai backend Startale (hanya bukti email).');
      console.log(dim('  Yang perlu disimpan adalah token Dynamic:'));
      console.log(dim('  F12 → Network → filter "api-app" → klik request → Headers → authorization: Bearer eyJ…'));
      console.log(dim('  lalu: node startale.js token'));
    } finally {
      rl.close();
    }
  },

  async token() {
    let raw = posArgs().slice(1).join(' ').trim();
    if (!raw) {
      const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
      try {
        console.log(dim('tempel token / baris "authorization: Bearer ..." lalu Enter:'));
        raw = (await rl.question('> ')).trim();
      } finally {
        rl.close();
      }
    }
    // bersihkan: prefix Bearer, kutip, newline
    raw = raw.replace(/^authorization\s*:\s*/i, '').replace(/^bearer\s+/i, '').replace(/["'\r\n]/g, '').trim();
    if (!raw) return warn('token kosong');
    if (raw.split('.').length !== 3) {
      return warn(`bukan JWT 3 bagian (dapat ${raw.split('.').length}) — pastikan hanya nilainya, tanpa "Bearer"`);
    }
    const p = useToken(raw);
    console.log('');
    if (p) {
      console.log(`  ${dim('iss     ')} ${p.iss || '-'}`);
      console.log(`  ${dim('sub     ')} ${p.sub || '-'}`);
      console.log(`  ${dim('exp     ')} ${p.exp ? new Date(p.exp * 1000).toISOString().slice(0, 19) + `Z (${tokenDaysLeft(raw)} hari)` : '-'}`);
    }
    const probe = await probeBackend(raw);
    if (probe.status === 200) ok(`token diterima backend (GET /points ${probe.status})`);
    else warn(`backend menolak token (${probe.status})`);
    printEnv();
  },

  async whoami() {
    const st = loadState();
    const token = st.token || ENV.TOKEN;
    if (!token) return warn('belum ada token — jalankan: node startale.js login');
    const p = jwtPayload(token) || {};
    console.log('');
    table(['FIELD', 'NILAI'], [
      ['email', st.email || ENV.EMAIL || '-'],
      ['jenis token', st.tokenKind || '-'],
      ['issuer', p.iss || '-'],
      ['subject', String(p.sub || '-').slice(0, 24)],
      ['kedaluwarsa', p.exp ? `${new Date(p.exp * 1000).toISOString().slice(0, 19)}Z (${tokenDaysLeft(token)} hari)` : '-'],
      ['tersimpan di', path.basename(statePath)],
    ], ['l', 'l']);
  },

  async verify() {
    const token = activeToken();
    if (!token) return warn('belum ada token');
    const probe = await probeBackend(token);
    if (probe.status === 200) {
      ok(`token valid · GET /points ${probe.status}`);
      if (probe.json && !JSON_QUIET()) console.log(JSON.stringify(probe.json).slice(0, 300));
    } else {
      fail(`token ditolak · ${probe.status} ${typeof probe.json === 'object' ? JSON.stringify(probe.json).slice(0, 160) : probe.text.slice(0, 160)}`);
    }
  },

  async points() {
    const data = await api('GET', '/points');
    if (JSON_OUT) return console.log(JSON.stringify(data, null, 2));

    const list = Array.isArray(data) ? data : (data && typeof data === 'object'
      ? Object.values(data).find((v) => Array.isArray(v)) || null
      : null);

    if (typeof data === 'number') {
      console.log('');
      console.log(`  ${dim('poin')} ${bold(data)}`);
      return;
    }

    if (!list || !list.length) {
      console.log('');
      return render(data);
    }

    // ledger poin: {id, type, causeVerbose, amount, createdAt}
    const isLedger = list.some((it) => it && typeof it === 'object' && 'amount' in it);
    if (!isLedger) {
      console.log('');
      const keys = Object.keys(list[0]).filter((k) => typeof list[0][k] !== 'object').slice(0, 5);
      table(keys.map((k) => k.toUpperCase()), list.slice(0, 20).map((it) => keys.map((k) => String(it[k] ?? '-'))), keys.map((k) => (typeof list[0][k] === 'number' ? 'r' : 'l')));
      return;
    }

    const total = list.reduce((a, it) => a + (Number(it.amount) || 0), 0);
    console.log('');
    console.log(`  ${dim('total poin')} ${bold(total)} ${dim('· ' + list.length + ' entri')}`);

    // ringkasan per sumber
    const bySource = new Map();
    for (const it of list) {
      const key = String(it.causeVerbose || it.type || 'lain');
      bySource.set(key, (bySource.get(key) || 0) + (Number(it.amount) || 0));
    }
    const top = [...bySource.entries()].sort((a, b) => b[1] - a[1]).slice(0, 5);
    console.log('');
    table(['SUMBER', 'POIN'], top.map(([k, v]) => [String(k).slice(0, 40), v]), ['l', 'r']);

    console.log('');
    table(['TANGGAL', 'JENIS', 'KETERANGAN', 'POIN'], list.slice(0, 15).map((it) => [
      String(it.createdAt || '').slice(0, 10),
      String(it.type || '-').slice(0, 10),
      String(it.causeVerbose || '-').slice(0, 34),
      (Number(it.amount) > 0 ? '+' : '') + (Number(it.amount) || 0),
    ]), ['l', 'l', 'l', 'r']);
  },

  async missions() {
    const auto = process.argv.includes('--auto');
    const data = await api('GET', '/mission');
    if (JSON_OUT) return console.log(JSON.stringify(data, null, 2));
    const list = Array.isArray(data) ? data : data?.missions || [];
    if (!list.length) return info('tidak ada misi');
    console.log('');
    if (auto) {
      let done = 0;
      for (const m of list) {
        const id = String(m.id || m.missionId || m.slug || '').toLowerCase();
        const title = String(m.title || m.name || '').toLowerCase();
        const finished = m.completed === true || m.claimed === true || m.status === 'completed';
        if (finished) continue;
        if (id.includes('daily-gm') || title.includes('gm')) {
          try {
            const r = await sendGm();
            if (r.already) {
              ok(`misi ${m.title || id}: ${dim('sudah tercatat hari ini')}`);
            } else {
              done += 1;
              ok(`misi otomatis: ${m.title || id} ${dim('terkirim')}`);
            }
          } catch (e) {
            if (!QUIET) warn(`gagal kirim ${m.title || id}: ${e.code}`);
          }
        }
      }
      if (!done && !QUIET) info('tidak ada misi yang bisa dikerjakan otomatis sekarang');
      console.log('');
    }

    table(['ID', 'MISI', 'STATUS', 'OTOMATIS', 'REWARD'], list.slice(0, 20).map((m) => {
      const id = String(m.id || m.missionId || m.slug || '').toLowerCase();
      const title = String(m.title || m.name || '').toLowerCase();
      const finished = m.completed === true || m.claimed === true || m.status === 'completed';
      const automatable = id.includes('daily-gm') || title.includes('gm');
      return [
        String(m.id || m.missionId || m.slug || '-').slice(0, 16),
        String(m.title || m.name || m.id).slice(0, 30),
        finished ? green('selesai') : yellow('terbuka'),
        finished ? dim('-') : automatable ? green('ya (GM)') : dim('butuh on-chain'),
        String(m.reward ?? m.points ?? '-'),
      ];
    }), ['l', 'l', 'l', 'l', 'r']);
  },

  async gm() {
    const g = gmStatus();
    if (g.done && !process.argv.includes('--force')) {
      ok(`GM hari ini sudah dikirim ${dim('(' + g.today + ')')} · total ${g.count}×`);
      return;
    }
    const res = await sendGm();
    if (JSON_OUT) return console.log(JSON.stringify(res, null, 2));
    if (res.already) ok(`GM ${bold(g.today)} sudah tercatat di server ${dim('(tidak perlu dikirim ulang)')}`);
    else ok(`GM terkirim untuk ${bold(g.today)}`);
    render(res);
  },

  async auto() {
    console.log(dim(
      `mode auto · GM harian (zona UTC${ENV.GM_TZ_OFFSET >= 0 ? '+' : ''}${ENV.GM_TZ_OFFSET}) · ` +
      (ENV.POLL_SECONDS === 86400 ? 'sekali per 24 jam, tepat setelah ganti hari' : `cek tiap ${Math.round(ENV.POLL_SECONDS / 60)} menit`),
    ));
    let round = 0;
    for (;;) {
      round += 1;
      try {
        const g = gmStatus();
        if (!g.done) {
          await sendGm();
          ok(`${new Date().toISOString().slice(11, 19)} · GM terkirim untuk ${g.today} ${dim('(total ' + (g.count + 1) + '×)')}`);
        } else if (!QUIET) {
          console.log(dim(`${new Date().toISOString().slice(11, 19)} · GM ${g.today} sudah · menunggu hari berikutnya`));
        }
        try {
          const pts = await api('GET', '/points');
          if (!QUIET) console.log(dim(`  poin: ${typeof pts === 'object' ? JSON.stringify(pts).slice(0, 90) : pts}`));
        } catch (e) {
          if (!QUIET) warn(`poin dilewati: ${e.code}`);
        }
      } catch (e) {
        if (e.status === 401) { fail('token ditolak — ambil token Dynamic baru: node startale.js token'); break; }
        warn(`putaran ${round}: ${e.code || ''} ${e.message}`);
      }
      if (ENV.MAX_ROUNDS && round >= ENV.MAX_ROUNDS) break;

      // jadwal berikutnya: tepat setelah pergantian hari (default 24 jam sekali).
      // POLL_SECONDS bisa dipakai untuk memaksa interval lain.
      const wait = ENV.POLL_SECONDS === 86400
        ? msUntilNextDay(ENV.GM_TZ_OFFSET) + 60_000 + Math.random() * 120_000
        : ENV.POLL_SECONDS * 1000 * (0.9 + Math.random() * 0.2);
      const h = Math.floor(wait / 3_600_000);
      const m = Math.round((wait % 3_600_000) / 60_000);
      if (!QUIET) console.log(dim(`tidur ${h > 0 ? h + ' jam ' : ''}${m} menit — GM berikutnya ${dayKey(ENV.GM_TZ_OFFSET, Date.now() + wait)}`));
      await sleep(wait);
    }
  },

  async liquidity() {
    const params = posArgs().slice(1);
    const qs = params.length ? '?' + params.join('&') : '';
    try {
      const data = await api('GET', '/liquidity-position' + qs);
      if (JSON_OUT) return console.log(JSON.stringify(data, null, 2));
      const list = Array.isArray(data) ? data : data?.positions || data?.items || [];
      if (!Array.isArray(list) || !list.length) return info('tidak ada posisi likuiditas' + (qs ? ` untuk ${qs}` : ''));
      console.log('');
      table(['POOL', 'TOKEN', 'NILAI USD', 'STATUS'], list.slice(0, 15).map((p) => [
        String(p.poolId || p.pool || p.id || '-').slice(0, 18),
        String(p.tokenSymbol || p.symbol || '-').slice(0, 12),
        String(p.valueUsd ?? p.liquidityPoolSizeUsd ?? '-'),
        p.inRange === true ? green('in range') : p.inRange === false ? yellow('out of range') : '-',
      ]), ['l', 'l', 'r', 'l']);
    } catch (e) {
      if (e.status === 404) return warn('endpoint likuiditas tidak tersedia untuk akun ini');
      throw e;
    }
  },

  async swap() {
    const a = posArgs().slice(1);
    const from = a[0] ? String(a[0]).toLowerCase() : '';
    const to = a[1] ? String(a[1]).toLowerCase() : '';
    const amountArg = a[2];
    const slipIdx = process.argv.indexOf('--slippage');
    const slippage = slipIdx > -1 ? Number(process.argv[slipIdx + 1]) : 1;
    const confirm = process.argv.includes('--confirm');

    if (!from || !to) {
      console.log('');
      console.log(`${bold('swap')} <dari> <ke> <jumlah> [--slippage 1] [--confirm]`);
      console.log(dim('  contoh: node startale.js swap eth usdsc 0.0003 --confirm'));
      console.log(dim('  arah yang didukung: eth→usdsc. usdsc→eth butuh izin Permit2 dari aplikasi.'));
      process.exitCode = 1;
      return;
    }

    if (from === 'usdsc' && to === 'eth') {
      console.log('');
      warn('swap USDSC→ETH tidak bisa dijalankan dari Node');
      console.log(dim('  Alasan teknis: program untuk arah ini memuat izin Permit2 bertanda tangan.'));
      console.log(dim('  Simulasi eth_call siapa pun berakhir "execution reverted 0x192b9e4e"'));
      console.log(dim('  karena izin itu sekali pakai dan dibuat wallet di aplikasi.'));
      console.log('');
      console.log(dim('  Lakukan di aplikasi, lalu cek hasil: node startale.js wallet'));
      process.exitCode = 2;
      return;
    }

    if (!(from === 'eth' && (to === 'usdsc' || to === 'usdsc.e'))) {
      console.log('');
      return warn('arah belum didukung · pakai: eth usdsc');
    }

    const amount = Number(amountArg);
    if (!Number.isFinite(amount) || amount <= 0) {
      return warn('jumlah tidak valid · contoh: 0.0003');
    }
    const amountWei = BigInt(Math.round(amount * 1e6)) * 10n ** 12n; // ETH (18) dari input desimal
    const holder = EVM_ADDR.test(ENV.WALLET_ADDRESS) ? ENV.WALLET_ADDRESS : '0x4200000000000000000000000000000000000006';

    console.log('');
    console.log(`  ${dim('arah     ')} ${bold('ETH')} → ${bold('USDSC')} ${dim('(Soneium 1868, router Startale)')}`);
    console.log(`  ${dim('jumlah   ')} ${amount} ETH`);

    const q = await quoteEthToUsdsc(amountWei, holder);
    if (!q.gross) return warn(`quote tidak tersedia · ${q.note}`);

    // Cek apakah program template membatasi output (cap). Kalau hasil untuk 1/2 nominal
    // sama dengan nominal penuh, artinya ada batas internal yang tidak boleh kita akali.
    const half = await quoteEthToUsdsc(amountWei / 2n, holder).catch(() => null);
    if (half?.gross && half.gross * 10n >= q.gross * 9n) {
      console.log('');
      warn(`program template membatasi output di ${fmtUnits(q.gross, 6)} USDSC`);
      console.log(dim('  nominal ' + amount + ' ETH dan ' + (amount / 2) + ' ETH menghasilkan output yang sama,'));
      console.log(dim('  artinya ada batas harga/likuiditas internal yang tidak bisa diubah dari luar.'));
      console.log(dim('  Transaksi TIDAK disusun — kalau dipaksa, ETH-mu masuk tetapi USDSC-nya tetap segitu.'));
      console.log('');
      console.log(dim('  Swap sebesar ini sebaiknya lewat aplikasi.'));
      process.exitCode = 4;
      return;
    }
    const gross = q.gross;
    const fee = (gross * BigInt(SWAP_FEE_BPS)) / 10000n;
    const net = gross - fee;
    const slipBp = BigInt(Math.max(0, Math.min(99, slippage))) * 100n;
    const minOut = net - (net * slipBp) / 10000n;

    console.log(`  ${dim('estimasi ')} ${fmtUnits(gross, 6)} USDSC ${dim('(fee ' + fmtUnits(fee, 6) + ')')}`);
    console.log(`  ${dim('minimum  ')} ${fmtUnits(minOut, 6)} USDSC ${dim('(slippage ' + slippage + '%)')}`);

    const prog = patchProgram(TEMPLATE_ETH_TO_USDSC, minOut, fee);
    const data = encodeSwap({ maxIn: amountWei, minOut, program: prog });

    const dry = await ethCall({ from: holder, to: ROUTER, data, value: amountWei });
    if (dry?.error) {
      warn(`simulasi gagal · ${JSON.stringify(dry.error).slice(0, 140)}`);
      console.log(dim('  transaksi TIDAK dikirim'));
      process.exitCode = 3;
      return;
    }
    ok('simulasi lolos');

    if (!confirm) {
      console.log('');
      warn('belum dikirim · tambahkan --confirm untuk broadcast');
      console.log(dim('  butuh PRIVATE_KEY di .env (kunci tetap di laptopmu)'));
      return;
    }
    if (!ENV.PRIVATE_KEY) {
      console.log('');
      return warn('PRIVATE_KEY belum diisi di .env — tidak ada yang dikirim');
    }

    const { createWalletClient, http: viemHttp } = await import('viem');
    const { privateKeyToAccount } = await import('viem/accounts');
    const account = privateKeyToAccount(ENV.PRIVATE_KEY.startsWith('0x') ? ENV.PRIVATE_KEY : '0x' + ENV.PRIVATE_KEY);
    const client = createWalletClient({ account, transport: viemHttp(ENV.SONEIUM_RPC) });

    warn(`mengirim ${amount} ETH dari ${account.address} …`);
    const hash = await client.sendTransaction({ to: ROUTER, data, value: amountWei, gas: 900000n });
    ok(`terkirim · ${hash}`);
    console.log(dim('  cek: node startale.js wallet'));
  },

  async auto() {
    console.log(dim(
      `mode auto · GM harian (zona UTC${ENV.GM_TZ_OFFSET >= 0 ? '+' : ''}${ENV.GM_TZ_OFFSET}) · ` +
      (ENV.POLL_SECONDS === 86400 ? 'sekali per 24 jam, tepat setelah ganti hari' : `cek tiap ${Math.round(ENV.POLL_SECONDS / 60)} menit`),
    ));
    let round = 0;
    for (;;) {
      round += 1;
      try {
        const g = gmStatus();
        if (!g.done) {
          await sendGm();
          ok(`${new Date().toISOString().slice(11, 19)} · GM terkirim untuk ${g.today} ${dim('(total ' + (g.count + 1) + '×)')}`);
        } else if (!QUIET) {
          console.log(dim(`${new Date().toISOString().slice(11, 19)} · GM ${g.today} sudah · menunggu hari berikutnya`));
        }
        try {
          const pts = await api('GET', '/points');
          if (!QUIET) console.log(dim(`  poin: ${typeof pts === 'object' ? JSON.stringify(pts).slice(0, 90) : pts}`));
        } catch (e) {
          if (!QUIET) warn(`poin dilewati: ${e.code}`);
        }
      } catch (e) {
        if (e.status === 401) { fail('token ditolak — ambil token Dynamic baru: node startale.js token'); break; }
        warn(`putaran ${round}: ${e.code || ''} ${e.message}`);
      }
      if (ENV.MAX_ROUNDS && round >= ENV.MAX_ROUNDS) break;

      // jadwal berikutnya: tepat setelah pergantian hari (default 24 jam sekali).
      // POLL_SECONDS bisa dipakai untuk memaksa interval lain.
      const wait = ENV.POLL_SECONDS === 86400
        ? msUntilNextDay(ENV.GM_TZ_OFFSET) + 60_000 + Math.random() * 120_000
        : ENV.POLL_SECONDS * 1000 * (0.9 + Math.random() * 0.2);
      const h = Math.floor(wait / 3_600_000);
      const m = Math.round((wait % 3_600_000) / 60_000);
      if (!QUIET) console.log(dim(`tidur ${h > 0 ? h + ' jam ' : ''}${m} menit — GM berikutnya ${dayKey(ENV.GM_TZ_OFFSET, Date.now() + wait)}`));
      await sleep(wait);
    }
  },

  async liquidity() {
    const params = posArgs().slice(1);
    const qs = params.length ? '?' + params.join('&') : '';
    try {
      const data = await api('GET', '/liquidity-position' + qs);
      if (JSON_OUT) return console.log(JSON.stringify(data, null, 2));
      const list = Array.isArray(data) ? data : data?.positions || data?.items || [];
      if (!Array.isArray(list) || !list.length) return info('tidak ada posisi likuiditas' + (qs ? ` untuk ${qs}` : ''));
      console.log('');
      table(['POOL', 'TOKEN', 'NILAI USD', 'STATUS'], list.slice(0, 15).map((p) => [
        String(p.poolId || p.pool || p.id || '-').slice(0, 18),
        String(p.tokenSymbol || p.symbol || '-').slice(0, 12),
        String(p.valueUsd ?? p.liquidityPoolSizeUsd ?? '-'),
        p.inRange === true ? green('in range') : p.inRange === false ? yellow('out of range') : '-',
      ]), ['l', 'l', 'r', 'l']);
    } catch (e) {
      if (e.status === 404) return warn('endpoint likuiditas tidak tersedia untuk akun ini');
      throw e;
    }
  },

  async auto() {
    console.log(dim(
      `mode auto · GM harian (zona UTC${ENV.GM_TZ_OFFSET >= 0 ? '+' : ''}${ENV.GM_TZ_OFFSET}) · ` +
      (ENV.POLL_SECONDS === 86400 ? 'sekali per 24 jam, tepat setelah ganti hari' : `cek tiap ${Math.round(ENV.POLL_SECONDS / 60)} menit`),
    ));
    let round = 0;
    for (;;) {
      round += 1;
      try {
        const g = gmStatus();
        if (!g.done) {
          await sendGm();
          ok(`${new Date().toISOString().slice(11, 19)} · GM terkirim untuk ${g.today} ${dim('(total ' + (g.count + 1) + '×)')}`);
        } else if (!QUIET) {
          console.log(dim(`${new Date().toISOString().slice(11, 19)} · GM ${g.today} sudah · menunggu hari berikutnya`));
        }
        try {
          const pts = await api('GET', '/points');
          if (!QUIET) console.log(dim(`  poin: ${typeof pts === 'object' ? JSON.stringify(pts).slice(0, 90) : pts}`));
        } catch (e) {
          if (!QUIET) warn(`poin dilewati: ${e.code}`);
        }
      } catch (e) {
        if (e.status === 401) { fail('token ditolak — ambil token Dynamic baru: node startale.js token'); break; }
        warn(`putaran ${round}: ${e.code || ''} ${e.message}`);
      }
      if (ENV.MAX_ROUNDS && round >= ENV.MAX_ROUNDS) break;

      // jadwal berikutnya: tepat setelah pergantian hari (default 24 jam sekali).
      // POLL_SECONDS bisa dipakai untuk memaksa interval lain.
      const wait = ENV.POLL_SECONDS === 86400
        ? msUntilNextDay(ENV.GM_TZ_OFFSET) + 60_000 + Math.random() * 120_000
        : ENV.POLL_SECONDS * 1000 * (0.9 + Math.random() * 0.2);
      const h = Math.floor(wait / 3_600_000);
      const m = Math.round((wait % 3_600_000) / 60_000);
      if (!QUIET) console.log(dim(`tidur ${h > 0 ? h + ' jam ' : ''}${m} menit — GM berikutnya ${dayKey(ENV.GM_TZ_OFFSET, Date.now() + wait)}`));
      await sleep(wait);
    }
  },

  async liquidity() {
    const params = posArgs().slice(1);
    const qs = params.length ? '?' + params.join('&') : '';
    try {
      const data = await api('GET', '/liquidity-position' + qs);
      if (JSON_OUT) return console.log(JSON.stringify(data, null, 2));
      const list = Array.isArray(data) ? data : data?.positions || data?.items || [];
      if (!Array.isArray(list) || !list.length) return info('tidak ada posisi likuiditas' + (qs ? ` untuk ${qs}` : ''));
      console.log('');
      table(['POOL', 'TOKEN', 'NILAI USD', 'STATUS'], list.slice(0, 15).map((p) => [
        String(p.poolId || p.pool || p.id || '-').slice(0, 18),
        String(p.tokenSymbol || p.symbol || '-').slice(0, 12),
        String(p.valueUsd ?? p.liquidityPoolSizeUsd ?? '-'),
        p.inRange === true ? green('in range') : p.inRange === false ? yellow('out of range') : '-',
      ]), ['l', 'l', 'r', 'l']);
    } catch (e) {
      if (e.status === 404) return warn('endpoint likuiditas tidak tersedia untuk akun ini');
      throw e;
    }
  },

  async referral() {
    const code = posArgs()[1] || ENV.REFERRAL_CODE;
    if (!code) return warn('contoh: node startale.js referral AGEFWD37');
    const res = await api('POST', '/user', { code });
    if (JSON_OUT) return console.log(JSON.stringify(res, null, 2));
    ok(`kode referral ${bold(code)} diterima`);
    if (res?.referral_code || res?.referral?.referral_code) {
      info(`kode kamu: ${bold(res.referral_code || res.referral.referral_code)}`);
    }
    render(res);
  },

  async wallet() {
    const st = loadState();
    const token = st.token || ENV.TOKEN;
    console.log('');
    if (st.email) console.log(`  ${dim('akun     ')} ${st.email}`);
    if (token) {
      const p = jwtPayload(token) || {};
      console.log(`  ${dim('dynamic  ')} ${String(p.sub || '-').slice(0, 32)} ${dim('(' + (p.iss || '-') + ')')}`);
    }

    let address = EVM_ADDR.test(ENV.WALLET_ADDRESS) ? ENV.WALLET_ADDRESS : '';
    let source = address ? '.env WALLET_ADDRESS' : '';

    if (!address && token) {
      try {
        const me = await api('GET', '/user');
        address = deepAddress(me) || '';
        source = address ? 'GET /user' : '';
        if (!address && !QUIET) info('backend tidak mengembalikan alamat — pakai WALLET_ADDRESS untuk memantau');
      } catch (e) {
        if (!QUIET) info(`GET /user tidak tersedia (${e.status || e.code}) — pakai WALLET_ADDRESS`);
      }
    }

    if (!address) {
      console.log('');
      warn('alamat wallet belum terbaca script');
      console.log(dim('  Aplikasi menyimpan alamat + kunci di perangkat (embedded wallet),'));
      console.log(dim('  jadi backend tidak selalu membagikannya ke klien lain.'));
      console.log(dim('  Isi manual di .env supaya bisa dipantau:'));
      console.log(dim('    WALLET_ADDRESS=0x...   (alamat yang kamu tautkan)'));
      return;
    }

    console.log(`  ${dim('alamat   ')} ${bold(address)} ${dim('· ' + source)}`);
    try {
      const bal = await nativeBalance(ENV.SONEIUM_RPC, address);
      console.log(`  ${dim('soneium  ')} ${bold(bal.toFixed(6))} ETH ${dim('(chain 1868, read-only)')}`);
    } catch (e) {
      warn(`gagal baca saldo Soneium: ${e.message}`);
    }
    for (const sym of ['USDSC', 'USDC', 'WETH']) {
      const tok = TOKENS[sym];
      try {
        const wei = await erc20Balance(ENV.SONEIUM_RPC, tok.address, address);
        console.log(`  ${dim((tok.symbol + '      ').slice(0, 9))} ${bold(fmtUnits(wei, tok.decimals))} ${tok.symbol}`);
      } catch { /* RPC sibuk */ }
    }
    console.log('');
    console.log(dim('  Read-only: script tidak memegang private key dan tidak menandatangani transaksi.'));
  },

  async debug() {
    const st = loadState();
    console.log(`${dim('api        ')} ${ENV.API_URL}`);
    console.log(`${dim('privy      ')} ${ENV.PRIVY_URL} ${dim('· app ' + ENV.PRIVY_APP_ID)}`);
    console.log(`${dim('origin     ')} ${ENV.ORIGIN}`);
    console.log(`${dim('email      ')} ${st.email || ENV.EMAIL || dim('belum diset')}`);
    console.log(`${dim('token      ')} ${st.token || ENV.TOKEN ? dim('ada') : red('kosong')}`);
    try {
      const r = await http('https://api-app.startale.com/health');
      ok(`backend hidup · ${r.text.trim()}`);
    } catch (e) {
      fail(`backend tidak merespons · ${e.message}`);
    }
    const token = st.token || ENV.TOKEN;
    if (token) {
      const probe = await probeBackend(token);
      if (probe.status === 200) ok('token diterima backend');
      else warn(`token ditolak backend · ${probe.status}`);
    }
  },
};

function render(obj) {
  if (obj === null || obj === undefined) return;
  if (typeof obj !== 'object') return console.log(obj);
  const rows = Object.entries(obj)
    .filter(([, v]) => typeof v !== 'object')
    .slice(0, 20)
    .map(([k, v]) => [k, String(v)]);
  if (rows.length) table(['FIELD', 'NILAI'], rows, ['l', 'l']);
}

function printEnv() {
  const st = loadState();
  console.log('');
  console.log(bold('siap tempel ke .env'));
  console.log(dim('─'.repeat(46)));
  if (st.email) console.log(`EMAIL=${st.email}`);
  if (st.token) {
    const kind = tokenKind(st.token);
    console.log(`TOKEN=${st.token}`);
    if (kind === 'privy') console.log(dim('# PERINGATAN: ini token Privy — backend akan menolaknya'));
  }
  console.log(dim('─'.repeat(46)));
}

const JSON_QUIET = () => JSON_OUT || QUIET;

function posArgs() {
  return process.argv.slice(2).filter((a) => !a.startsWith('-'));
}

// ─────────────────────────────────────── main ───────────────────────────────────────
async function main() {
  const argv = posArgs();
  const cmd = argv[0] || 'whoami';
  banner();
  const fn = cmds[cmd];
  if (!fn) {
    console.log(`${bold('startale.js')} ${dim('v' + VERSION)}`);
    console.log('');
    table(['PERINTAH', 'KETERANGAN'], [
      ['login', 'email + kode OTP (Privy passwordless)'],
      ['token <jwt>', 'pakai access token Dynamic dari browser'],
      ['whoami', 'isi token yang tersimpan'],
      ['verify', 'uji token ke backend'],
      ['points', 'poin akun'],
      ['missions', 'daftar misi'],
      ['referral <KODE>', 'pasang kode referral (mis. AGEFWD37)'],
      ['gm', 'kirim misi harian GM (sekali per hari)'],
      ['auto', 'loop: GM harian + pantau poin'],
      ['missions --auto', 'kerjakan misi yang bisa lewat API (GM)'],
      ['wallet', 'alamat tertaut + saldo Soneium (read-only)'],
      ['liquidity', 'posisi likuiditas (read-only)'],
      ['swap [DARI] [KE]', 'preflight swap: token, saldo, dan batasannya'],
      ['debug', 'tes backend + token'],
    ], ['l', 'l']);
    console.log(`\n${dim('contoh:')} node startale.js login`);
    process.exitCode = 1;
    return;
  }
  const needsAuth = ['points', 'missions', 'gm', 'auto', 'liquidity', 'referral', 'verify'];
  if (needsAuth.includes(cmd)) {
    const tok = activeToken();
    if (!tok) {
      const st = loadState();
      if (st.privyToken) {
        warn('yang tersimpan hanya token Privy — backend Startale menolaknya');
      } else {
        warn('belum ada token');
      }
      console.log(dim('  ambil token Dynamic: F12 → Network → filter "api-app" → Headers → authorization: Bearer eyJ…'));
      console.log(dim('  lalu: node startale.js token'));
      process.exitCode = 1;
      return;
    }
    if (tokenKind(tok) === 'privy' && !process.argv.includes('--force')) {
      warn('token aktif kamu masih token Privy — server akan menjawab "Could not extract claims from token!"');
      console.log(dim('  ganti dengan token Dynamic: node startale.js token'));
      process.exitCode = 1;
      return;
    }
  }

  await fn();
}

main().catch((e) => {
  fail(e.code ? `[${e.code}] ${e.message}` : e.message);
  if (e.status === 401) console.log(dim('  token tidak valid → node startale.js token <jwt>'));
  if (e.status === 400 && e.body) console.log(dim('  detail: ' + JSON.stringify(e.body).slice(0, 200)));
  if (process.env.DEBUG) console.error(e);
  process.exit(1);
});
