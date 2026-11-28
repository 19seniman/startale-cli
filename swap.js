#!/usr/bin/env node
/**
 * swap.js — swap interaktif Startale (Soneium)
 * author 19Seniman
 *
 * Menu -> pilih pair -> masukkan jumlah -> quote + simulasi -> konfirmasi -> kirim.
 * Kunci (kalau diisi) tetap di .env laptop sendiri; script ini tidak mengirimkannya ke mana pun.
 */
import 'dotenv/config';
import readline from 'node:readline/promises';

const VERSION = '1.0.0';
const NO_COLOR = !!process.env.NO_COLOR || !process.stdout.isTTY;
const C = (c) => (s) => (NO_COLOR ? String(s) : `\u001b[${c}m${s}\u001b[0m`);
const dim = C('2'), bold = C('1'), cyan = C('36'), green = C('32'), yellow = C('33'), red = C('31');

function banner() {
  if (!process.stdout.isTTY) return;
  const w = 46;
  const line = (l, r) => dim(l + '─'.repeat(w) + r);
  const row = (a, b) => dim('│') + ' ' + bold(a.padEnd(9)) + ' ' + b.padEnd(w - 11) + dim('│');
  console.log('');
  console.log(line('┌', '┐'));
  console.log(dim('│') + ' ' + cyan(bold('S T A R T A L E')) + dim('  swap'.padEnd(w - 19)) + dim('│'));
  console.log(row('project', 'Startale · Soneium (1868)'));
  console.log(row('author', '19Seniman'));
  console.log(row('build', `v${VERSION}`));
  console.log(line('└', '┘'));
  console.log('');
}

const ok = (m) => console.log(`${green('✔')} ${m}`);
const warn = (m) => console.log(`${yellow('!')} ${m}`);
const fail = (m) => console.log(`${red('✖')} ${m}`);
const info = (m) => console.log(`${cyan('·')} ${m}`);

// ───────────────────────────── konfigurasi ─────────────────────────────
const ENV = {
  RPC: process.env.SONEIUM_RPC || 'https://rpc.soneium.org',
  PRIVATE_KEY: (process.env.PRIVATE_KEY || '').trim(),
  WALLET_ADDRESS: (process.env.WALLET_ADDRESS || '').trim(),
  SLIPPAGE_PCT: Number(process.env.SLIPPAGE_PCT || 1),
};

const ROUTER = '0x206D7FBBD740780D7eFf488D40744276e8dAf077';
const LOGIC = '0xacad7a6ecb6a62bd7f61baab28ac35f4293ab475';
const NATIVE = '0xeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee';
const USDSC = '0x3f99231dD03a9F0E7e3421c92B7b90fbe012985a';
const USDSC_DEC = 6;

/** cetakan program ETH→USDSC dari tx sukses 0xf328c833… (358 byte) */
const TEMPLATE_ETH_TO_USDSC = '0b000000f3003f99231dd03a9f0e7e3421c92b7b90fbe012985a01eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeffffffffffffffffffffffffffffffffffffffffffffffffffff4a19df0b800006ffffffff039099f8b695249baa9a7efde5d3f84197820fcdbbffffffff13360e68faccca8ca495c1b759fd9eee466db9fb323f99231dd03a9f0e7e3421c92b7b90fbe012985aba9986d2381edf1da03b0b9c1f8b00dc4aacc369000000000001f023529cb21581d8460539781849b756f4698800ffffffffff00420000000000000000000000000000000000000607ffffffff00eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee143f99231dd03a9f0e7e3421c92b7b90fbe012985a0000000000000000000000000000000000000000000000000000000000000b00000000660d3f99231dd03a9f0e7e3421c92b7b90fbe012985a000000000000000000000000000000000000000000000000000000000005020b';

const MIN_ETH = 0.0001;
const MIN_USDSC = 0.3;
const FEE_BPS = 86;
const SEL_SWAP = '0xa5d4096b';
const ERR_INSUFFICIENT = '0x8abc297b';
const MAX_SAFE_ETH = 0.0002; // di atas ini program template membatasi output

const hex32 = (v) => BigInt(v).toString(16).padStart(64, '0');
const fmt = (wei, dec) => {
  const base = 10n ** BigInt(dec);
  const i = wei / base;
  const f = (wei % base).toString().padStart(dec, '0').slice(0, 6).replace(/0+$/, '');
  return i.toString() + (f ? '.' + f : '');
};

function patchProgram(templateHex, outAmount, feeAmount) {
  const b = Buffer.from(templateHex, 'hex');
  b.writeUIntBE(Number(outAmount), b.length - 3, 3);
  b.writeUIntBE(Math.min(0xffff, Number(feeAmount)), 299, 2);
  return b;
}

function encodeSwap({ maxIn, minOut, program }) {
  const tail = Buffer.from(program).toString('hex');
  return SEL_SWAP
    + LOGIC.slice(2).padStart(64, '0')
    + NATIVE.slice(2).padStart(64, '0')
    + USDSC.slice(2).padStart(64, '0')
    + hex32(maxIn) + hex32(minOut) + hex32(192) + hex32(program.length)
    + tail.padEnd(Math.ceil(tail.length / 64) * 64, '0');
}

async function rpc(method, params) {
  const r = await fetch(ENV.RPC, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
    signal: AbortSignal.timeout(25000),
  });
  return r.json();
}

const ethCall = (from, data, value = 0) =>
  rpc('eth_call', [{ from, to: ROUTER, data, value: '0x' + BigInt(value).toString(16) }, 'latest']);

/** quote lewat revert-oracle: minta output mustahil, router menyebut yang tersedia */
async function quote(amountWei, from) {
  const prog = patchProgram(TEMPLATE_ETH_TO_USDSC, 0xffffff, 0);
  const res = await ethCall(from, encodeSwap({ maxIn: amountWei, minOut: 0xffffff, program: prog }), amountWei);
  if (res?.result) return { gross: null };
  const d = String(res?.error?.data || '');
  if (d.startsWith(ERR_INSUFFICIENT)) return { gross: BigInt('0x' + d.slice(138, 202)) };
  throw new Error(res?.error?.message || 'quote gagal');
}

// ───────────────────────────── alur interaktif ─────────────────────────────
async function main() {
  banner();
  const rl = readline.createInterface({ input: process.stdin, terminal: !!process.stdin.isTTY });
  const it = rl[Symbol.asyncIterator]();
  /** baca satu baris — aman untuk TTY maupun stdin yang di-pipe */
  const ask = async (q) => {
    process.stdout.write(q);
    const { value, done } = await it.next();
    if (done) throw new Error('input berakhir (stdin ditutup)');
    return String(value ?? '').trim();
  };
  try {
    console.log('  pilih pair swap:');
    console.log(`   ${bold('1')}. ETH  → USDSC`);
    console.log(`   ${bold('2')}. USDSC → ETH`);
    console.log('');

    const pick = await ask('  nomor  : ');
    const dir = pick === '1' ? 'eth2usdsc' : pick === '2' ? 'usdsc2eth' : '';
    if (!dir) return warn('nomor tidak dikenal — pakai 1 atau 2');

    const isEthIn = dir === 'eth2usdsc';
    const unit = isEthIn ? 'ETH' : 'USDSC';
    const min = isEthIn ? MIN_ETH : MIN_USDSC;
    console.log('');
    console.log(`  ${dim('arah   ')} ${bold(isEthIn ? 'ETH → USDSC' : 'USDSC → ETH')}`);
    console.log(`  ${dim('minimal')} ${min} ${unit}`);

    const raw = (await ask(`  jumlah ${unit}: `)).replace(',', '.');
    const amount = Number(raw);
    if (!Number.isFinite(amount) || amount <= 0) return warn('jumlah tidak valid');
    if (amount < min) return warn(`minimal ${min} ${unit} — kamu memasukkan ${amount} ${unit}`);

    console.log('');
    if (!isEthIn) {
      warn('USDSC → ETH belum bisa dieksekusi dari script');
      console.log(dim('  program arah ini memuat izin Permit2 bertanda tangan; simulasi selalu'));
      console.log(dim('  berakhir "execution reverted 0x192b9e4e" karena izinnya sekali pakai.'));
      console.log('');
      console.log(dim('  Lakukan di aplikasi Startale, lalu cek hasilnya:'));
      console.log(dim('    node startale.js wallet'));
      process.exitCode = 2;
      return;
    }

    const amountWei = BigInt(Math.round(amount * 1e6)) * 10n ** 12n;
    const holder = /^0x[0-9a-fA-F]{40}$/.test(ENV.WALLET_ADDRESS) ? ENV.WALLET_ADDRESS : '0x4200000000000000000000000000000000000006';

    info('mengambil quote dari router…');
    const q = await quote(amountWei, holder);
    if (!q.gross) return warn('quote tidak tersedia untuk nominal ini');

    // deteksi batas output program template
    const half = await quote(amountWei / 2n, holder).catch(() => null);
    if (half?.gross && half.gross * 10n >= q.gross * 9n) {
      console.log('');
      warn(`program template membatasi output di ${fmt(q.gross, USDSC_DEC)} USDSC`);
      console.log(dim(`  0.0001 ETH dan ${amount} ETH menghasilkan output yang sama.`));
      console.log(dim('  Kalau dipaksa, ETH-mu masuk tetapi USDSC tetap segitu. Transaksi tidak disusun.'));
      console.log('');
      console.log(dim(`  Batas aman template ini: ${MAX_SAFE_ETH} ETH per swap.`));
      process.exitCode = 4;
      return;
    }

    const fee = (q.gross * BigInt(FEE_BPS)) / 10000n;
    const net = q.gross - fee;
    const minOut = net - (net * BigInt(Math.round(ENV.SLIPPAGE_PCT * 100))) / 10000n;

    console.log(`  ${dim('estimasi')} ${fmt(q.gross, USDSC_DEC)} USDSC ${dim('(fee ' + fmt(fee, USDSC_DEC) + ')')}`);
    console.log(`  ${dim('minimum ')} ${fmt(minOut, USDSC_DEC)} USDSC ${dim('(slippage ' + ENV.SLIPPAGE_PCT + '%)')}`);

    const program = patchProgram(TEMPLATE_ETH_TO_USDSC, minOut, fee);
    const data = encodeSwap({ maxIn: amountWei, minOut, program });

    info('simulasi eth_call…');
    const dry = await ethCall(holder, data, amountWei);
    if (dry?.error) {
      warn(`simulasi gagal · ${JSON.stringify(dry.error).slice(0, 140)}`);
      console.log(dim('  transaksi tidak dikirim'));
      process.exitCode = 3;
      return;
    }
    ok('simulasi lolos');

    if (!ENV.PRIVATE_KEY) {
      console.log('');
      warn('PRIVATE_KEY belum diisi di .env — hanya menyiapkan, tidak mengirim');
      console.log(dim('  isi PRIVATE_KEY=0x… di .env kalau ingin script ini yang broadcast'));
      return;
    }

    console.log('');
    const yes = (await ask(`  kirim ${amount} ETH sekarang? (y/n): `)).toLowerCase();
    if (yes !== 'y') return info('dibatalkan');

    const { createWalletClient, http } = await import('viem');
    const { privateKeyToAccount } = await import('viem/accounts');
    const account = privateKeyToAccount(ENV.PRIVATE_KEY.startsWith('0x') ? ENV.PRIVATE_KEY : '0x' + ENV.PRIVATE_KEY);
    const client = createWalletClient({ account, transport: http(ENV.RPC) });

    info(`mengirim dari ${account.address} …`);
    const hash = await client.sendTransaction({ to: ROUTER, data, value: amountWei, gas: 900000n });
    ok(`terkirim · ${hash}`);
    console.log(dim(`  https://soneium.blockscout.com/tx/${hash}`));
    console.log(dim('  cek saldo: node startale.js wallet'));
  } finally {
    rl.close();
  }
}

main().catch((e) => {
  fail(e.shortMessage || e.message);
  process.exit(1);
});
