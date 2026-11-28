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

const VERSION = '1.1.0';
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

/**
 * Calldata hasil swap nyata ETH→USDSC (756-byte program) — tx 0xa2d977dd…
 * Terbukti replay-nya lolos eth_call: 0.0002 ETH -> 0.327466 USDSC.
 * Ukuran trade terkunci di dalam program, jadi mode ini hanya untuk nominal tetap.
 */
const MIN_ETH = 0.0001;
const MIN_USDSC = 0.3;

const REPLAY_ETH_TO_USDSC = {
  raw: '0xa5d4096b000000000000000000000000acad7a6ecb6a62bd7f61baab28ac35f4293ab475000000000000000000000000eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee0000000000000000000000003f99231dd03a9f0e7e3421c92b7b90fbe012985a0000000000000000000000000000000000000000000000000000b5e620f48000000000000000000000000000000000000000000000000000000000000004fe0000000000000000000000000000000000000000000000000000000000000000c000000000000000000000000000000000000000000000000000000000000002f40b00000281003f99231dd03a9f0e7e3421c92b7b90fbe012985a01eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeffffffffffffffffffffffffffffffffffffffffffffffffffff4a19df0b800006ffffffff13360e68faccca8ca495c1b759fd9eee466db9fb323f99231dd03a9f0e7e3421c92b7b90fbe012985aba9986d2381edf1da03b0b9c1f8b00dc4aacc369000000000001f023529cb21581d8460539781849b756f4698800ffffffff029099f8b695249baa9a7efde5d3f84197820fcdbb0000000013360e68faccca8ca495c1b759fd9eee466db9fb320000000000000000000000000000000000000000ba9986d2381edf1da03b0b9c1f8b00dc4aacc3690001f400000a000000000000000000000000000000000000000000000000025441c4c5cc00d33bd9409f742d511ee01db1667b0000000002f0043bb0ba98ccef60d19a73e8ad6ed5fd2dc70d000000000230f4fddb02a82076694682dcc9fc92e3aecff99c03e37af6029fcca0a1af56d34c88156e8857a5f430db7a6382ffffffff02b4c171c54f1050f40bfa2626a9fdf0d30f4d94f10d624e5d12360e68faccca8ca495c1b759fd9eee466db9fb3200000000000000000000000000000000000000003f99231dd03a9f0e7e3421c92b7b90fbe012985a000bb800003c0000000000000000000000000000000000000000ffffffff12360e68faccca8ca495c1b759fd9eee466db9fb323a337a6ada9d885b6ad95ec48f9b75f197b5ae353f99231dd03a9f0e7e3421c92b7b90fbe012985a0000640000010000000000000000000000000000000000000000ffffffffff00420000000000000000000000000000000000000607ffffffff00eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee143f99231dd03a9f0e7e3421c92b7b90fbe012985a0000000000000000000000000000000000000000000000000000000000000af7000000660d3f99231dd03a9f0e7e3421c92b7b90fbe012985a000000000000000000000000000000000000000000000000000000000004fe00000000000000000000000000',
  amountEth: 0.0002,
  amountWei: 200000000000000n,
  expectedUsdsc: 0.327466,
};

const hex32 = (v) => BigInt(v).toString(16).padStart(64, '0');
const fmt = (wei, dec) => {
  const base = 10n ** BigInt(dec);
  const i = wei / base;
  const f = (wei % base).toString().padStart(dec, '0').slice(0, 6).replace(/0+$/, '');
  return i.toString() + (f ? '.' + f : '');
};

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

/** turunkan minOut di calldata (argumen word-4 dan 3 byte ekor program) */
function relaxMinOut(raw, newMin) {
  const progLen = parseInt(raw.slice(10 + 192 * 2, 10 + 192 * 2 + 64), 16);
  const progStart = 10 + (192 + 32) * 2;
  const word4 = 10 + 4 * 64;
  const tail = progStart + (progLen - 3) * 2;
  const hex = BigInt(newMin).toString(16).padStart(6, '0');
  return raw.slice(0, word4) + hex32(newMin) + raw.slice(word4 + 64, tail) + hex + raw.slice(progStart + progLen * 2);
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

    if (Math.abs(amount - REPLAY_ETH_TO_USDSC.amountEth) > 1e-9) {
      console.log('');
      warn(`mode ini hanya nominal tetap ${REPLAY_ETH_TO_USDSC.amountEth} ETH`);
      console.log(dim('  Ukuran trade terkunci di dalam program 756-byte; nominal lain tidak bisa disusun'));
      console.log(dim('  tanpa encoder milik aplikasi. Untuk nominal bebas, swap di aplikasi.'));
      process.exitCode = 5;
      return;
    }

    const amountWei = REPLAY_ETH_TO_USDSC.amountWei;
    const holder = /^0x[0-9a-fA-F]{40}$/.test(ENV.WALLET_ADDRESS) ? ENV.WALLET_ADDRESS : '0x4200000000000000000000000000000000000006';

    const minOut = ((BigInt(REPLAY_ETH_TO_USDSC.expectedUsdsc * 1e6) * BigInt(10000 - Math.round(ENV.SLIPPAGE_PCT * 100))) / 10000n);
    console.log(`  ${dim('estimasi')} ±${REPLAY_ETH_TO_USDSC.expectedUsdsc} USDSC ${dim('(ukur nyata, bukan tebakan)')}`);
    console.log(`  ${dim('minimum ')} ${fmt(minOut, USDSC_DEC)} USDSC ${dim('(slippage ' + ENV.SLIPPAGE_PCT + '%)')}`);

    const data = relaxMinOut(REPLAY_ETH_TO_USDSC.raw, minOut);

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
