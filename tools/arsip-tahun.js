#!/usr/bin/env node
/* ============================================================================
 * arsip-tahun.js — Menyalin data/ (tahun aktif) menjadi arsip data/<tahun>/
 *
 *   node tools/arsip-tahun.js 2026          # arsipkan tahun 2026
 *   node tools/arsip-tahun.js 2026 --timpa  # timpa arsip yang sudah ada
 *
 * Jalankan SEBELUM TAHUN_AKTIF di config.js diganti ke tahun berikutnya dan
 * sebelum Operator mengunggah data tahun baru, supaya data tahun lama tidak hilang.
 * Hanya berkas data publik yang disalin (yang sama dengan hasil sinkron otomatis).
 * ========================================================================== */
'use strict';
const fs = require('fs'), path = require('path');
const ROOT = path.resolve(__dirname, '..'), SRC = path.join(ROOT, 'data');
const th = parseInt(process.argv[2], 10), timpa = process.argv.includes('--timpa');
if (!(th >= 2000 && th <= 2100)) { console.error('Pakai: node tools/arsip-tahun.js <tahun> [--timpa]'); process.exit(2); }
const man = JSON.parse(fs.readFileSync(path.join(SRC, 'manifest.json'), 'utf8'));
const m = /(\d{2})-(\d{2})-(\d{4})/.exec(String(man.sig || ''));
const thData = m ? Number(m[3]) : 0;
if (thData && thData !== th && thData !== th + 1) { console.error('Data di data/ bertanggal tahun ' + thData + ', bukan ' + th + '. Dibatalkan.'); process.exit(3); }
const DST = path.join(SRC, String(th));
if (fs.existsSync(DST) && !timpa) { console.error('Arsip ' + th + ' sudah ada. Tambahkan --timpa bila memang ingin menimpa.'); process.exit(4); }
fs.mkdirSync(DST, { recursive: true });
let n = 0;
for (const f of fs.readdirSync(SRC)) {
  const p = path.join(SRC, f);
  if (!fs.statSync(p).isFile()) continue;
  fs.copyFileSync(p, path.join(DST, f)); n++;
}
console.log('Arsip ' + th + ': ' + n + ' berkas disalin ke data/' + th + '/ (data bertanggal ' + (thData || '?') + ').');
