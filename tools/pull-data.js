#!/usr/bin/env node
/* ============================================================================
 * pull-data.js — Menarik data PUBLIK dari REST API Apps Script → data/*.json (tahun aktif)
 *                 dan data/<tahun>/*.json (tahun lain) bila server menyimpan per tahun
 *
 *   node tools/pull-data.js [--api https://script.google.com/macros/s/XXXX/exec]
 *
 * Tanpa kredensial apa pun (hanya endpoint GET publik). Berkas hanya ditulis bila
 * isinya berubah, sehingga `git diff` kosong bila tidak ada data baru.
 * Pengaman: gagal (tanpa menimpa) bila server membalas galat atau dataset kosong.
 * ========================================================================== */
'use strict';
const fs = require('fs'), path = require('path'), crypto = require('crypto');
const ROOT = path.resolve(__dirname, '..');
const D = p => path.join(ROOT, 'data', p);
const argv = process.argv.slice(2);
let API = argv.includes('--api') ? argv[argv.indexOf('--api') + 1] : '';
if (!API) { const m = /API_URL:\s*"([^"]+)"/.exec(fs.readFileSync(path.join(ROOT, 'config.js'), 'utf8')); API = m && m[1]; }
if (!API || /GANTI|XXXX/i.test(API)) { console.error('API_URL belum diisi (config.js atau --api).'); process.exit(2); }
// Akhir baris disamakan (CRLF Windows → LF) agar hash sama di komputer mana pun.
const sha = s => crypto.createHash('sha1').update(s.replace(/\r\n/g, '\n')).digest('hex').slice(0, 12);

async function get(params) {
  const u = API + (API.includes('?') ? '&' : '?') + new URLSearchParams(params);
  let last;
  for (let i = 0; i < 3; i++) {
    try {
      const r = await fetch(u, { redirect: 'follow' });
      const txt = await r.text();
      if (!r.ok) throw new Error('HTTP ' + r.status);
      const j = JSON.parse(txt);
      if (!j.success) throw new Error(j.message || 'success=false');
      return j.data;
    } catch (e) { last = e; await new Promise(r => setTimeout(r, 1500 * (i + 1))); }
  }
  throw new Error('GET ' + JSON.stringify(params) + ' gagal: ' + last.message);
}
function writeIfChanged(file, text) {
  const p = D(file);
  const old = fs.existsSync(p) ? fs.readFileSync(p, 'utf8') : null;
  if (old === text) return false;
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, text); return true;
}
const CFG = fs.readFileSync(path.join(ROOT, 'config.js'), 'utf8');
const cfgNum = k => { const m = new RegExp(k + ':\\s*(\\d{4})').exec(CFG); return m ? Number(m[1]) : 0; };
const T_AKTIF = cfgNum('TAHUN_AKTIF') || new Date().getFullYear();
/* Tahun data dari dd-mm-yyyy pada sig/ts (0 bila tak ada). */
const tahunDari = s => { const m = /(\d{2})-(\d{2})-(\d{4})/.exec(String(s || '')); return m ? Number(m[3]) : 0; };

/* Tahun yang sudah punya data SP2D di server: dibuka lebih dulu oleh adaptor.js bila pengunjung belum memilih tahun. */
const TAHUN_ISI = [];

async function tarikTahun(tahun, dir) {
  const q = tahun ? { tahun } : {};
  let v0 = await get({ action: 'ver', ...q });
  const out = {};
  for (const n of ['dataset', 'shat3', 'monthly', 'pnbp', 'history']) out[n] = await get({ action: 'live', name: n, v: v0.ver[n], ...q });
  /* Realisasi Akrual: hanya server per tahun yang punya (ver.akrual); '0' = belum pernah diunggah, berkas situs dibiarkan. */
  const adaAkrual = v0.ver.akrual != null && String(v0.ver.akrual) !== '0';
  if (adaAkrual) out.akrual = await get({ action: 'live', name: 'akrual', v: v0.ver.akrual, ...q });
  const adaKontrak = v0.ver.kontrak != null && String(v0.ver.kontrak) !== '0';
  if (adaKontrak) out.kontrak = await get({ action: 'live', name: 'kontrak', v: v0.ver.kontrak, ...q });
  const adaPok = v0.ver.pok != null && String(v0.ver.pok) !== '0';
  if (adaPok) out.pok = await get({ action: 'live', name: 'pok', v: v0.ver.pok, ...q });
  const adaBulan = v0.ver.bulan != null && String(v0.ver.bulan) !== '0';
  if (adaBulan) out.bulan = await get({ action: 'live', name: 'bulan', v: v0.ver.bulan, ...q });
  const adaIlaspp = v0.ver.ilaspp != null && String(v0.ver.ilaspp) !== '0';
  if (adaIlaspp) out.ilaspp = await get({ action: 'live', name: 'ilaspp', v: v0.ver.ilaspp, ...q });
  const adaUpTup = v0.ver.uptup != null && String(v0.ver.uptup) !== '0';
  if (adaUpTup) out.uptup = await get({ action: 'live', name: 'uptup', v: v0.ver.uptup, ...q });
  const adaRpd = v0.ver.rpd != null && String(v0.ver.rpd) !== '0';
  if (adaRpd) out.rpd = await get({ action: 'live', name: 'rpd', v: v0.ver.rpd, ...q });
  const v1 = await get({ action: 'ver', ...q });
  if (JSON.stringify(v1.ver) !== JSON.stringify(v0.ver)) { console.log('Data berubah saat ditarik; ulangi satu kali.'); v0 = v1; for (const n of Object.keys(out)) out[n] = await get({ action: 'live', name: n, v: v0.ver[n], ...q }); }

  /* pengaman: jangan menimpa dataset tahun yang sama dengan kosong */
  if (!out.dataset.hasServerData || !out.dataset.dataset || !(out.dataset.dataset.rows || []).length) {
    const f = D(dir + 'dataset.json');
    if (fs.existsSync(f)) {
      const lama = JSON.parse(fs.readFileSync(f, 'utf8'));
      const tl = tahunDari(lama.dataset && lama.dataset.meta && lama.dataset.meta.ts);
      if (lama.hasServerData && (!tahun || !tl || tl === tahun || tl === tahun + 1)) throw new Error('Server membalas dataset ' + (tahun || '') + ' kosong padahal sebelumnya ada — tidak menimpa');
    }
  }

  const changed = [];
  const files = { dataset: 'dataset.json', shat3: 'shat3.json', monthly: 'monthly.json', pnbp: 'pnbp.json' };
  for (const [n, f] of Object.entries(files)) if (writeIfChanged(dir + f, JSON.stringify(out[n]))) changed.push(dir + f);
  const ak = out.akrual && out.akrual.akrual;
  /* Akrual hanya dari berkas 16 segmen; keterangan peninggalan laporan lama tidak ikut ditulis. */
  if (ak) { ['sumber_lock', 'catatan', 'kolom_coa', 'kolom_lock'].forEach(k => delete ak[k]); [ak.total, ...(ak.satker || [])].forEach(o => { if (o) ['pagu_span', 'blokir_span', 'selisih_pagu_sakti', 'selisih_12'].forEach(k => delete o[k]); }); }
  if (ak && Array.isArray(ak.coa) && ak.coa.length && !Array.isArray(ak.d16)) console.log('Akrual server bukan data 16 segmen: tidak ditulis.');
  else if (ak && Array.isArray(ak.coa) && ak.coa.length) {
    const tsAk = w => { const m = /(\d{2})-(\d{2})-(\d{4})\s+(\d{2}):(\d{2})/.exec(String(w || '')); return m ? m[3] + m[2] + m[1] + m[4] + m[5] : ''; };
    let lama = null; try { lama = JSON.parse(fs.readFileSync(D(dir + 'akrual-sulsel.json'), 'utf8')); } catch (e) {}
    if (lama && tsAk(lama.waktu_unduh) > tsAk(ak.waktu_unduh)) console.log('Akrual server (' + ak.waktu_unduh + ') lebih lama dari berkas situs (' + lama.waktu_unduh + '): tidak menimpa.');
    else if (writeIfChanged(dir + 'akrual-sulsel.json', JSON.stringify(ak))) changed.push(dir + 'akrual-sulsel.json');
  }

  const ko = out.kontrak && out.kontrak.kontrak;
  /* Repository ini publik: hanya data yang namanya sudah disamarkan server (bertanda samar) yang ditulis. */
  if (ko && Array.isArray(ko.rows) && ko.rows.length && typeof ko.samar !== 'number') console.log('Kontrak server belum disamarkan (Situs.gs versi lama): tidak ditulis.');
  else if (ko && Array.isArray(ko.rows) && ko.rows.length) {
    const tsK = w => { const m = /(\d{2})-(\d{2})-(\d{4})\s+(\d{2}):(\d{2})/.exec(String(w || '')); return m ? m[3] + m[2] + m[1] + m[4] + m[5] : ''; };
    let lama = null; try { lama = JSON.parse(fs.readFileSync(D(dir + 'kontrak.json'), 'utf8')); } catch (e) {}
    if (lama && tsK(lama.waktu_unduh) > tsK(ko.waktu_unduh)) console.log('Kontrak server (' + ko.waktu_unduh + ') lebih lama dari berkas situs (' + lama.waktu_unduh + '): tidak menimpa.');
    else if (writeIfChanged(dir + 'kontrak.json', JSON.stringify(ko))) changed.push(dir + 'kontrak.json');
  }

  const pk = out.pok && out.pok.pok;
  if (pk && pk.sat && Object.keys(pk.sat).length) {
    const tsP = w => { const m = /(\d{2})-(\d{2})-(\d{4})\s+(\d{2}):(\d{2})/.exec(String(w || '')); return m ? m[3] + m[2] + m[1] + m[4] + m[5] : ''; };
    let lama = null; try { lama = JSON.parse(fs.readFileSync(D(dir + 'pok.json'), 'utf8')); } catch (e) {}
    if (lama && tsP(lama.waktu) > tsP(pk.waktu)) console.log('POK server (' + pk.waktu + ') lebih lama dari berkas situs (' + lama.waktu + '): tidak menimpa.');
    else if (writeIfChanged(dir + 'pok.json', JSON.stringify(pk))) changed.push(dir + 'pok.json');
  }

  /* Snapshot bulanan: gabung per bulan; bulan yang sudah ada di situs hanya ditimpa oleh data yang tidak lebih lama. */
  const bl = out.bulan && out.bulan.bulan;
  if (bl && typeof bl === 'object' && Object.keys(bl).length) {
    const tsB = w => { const m = /(\d{2})-(\d{2})-(\d{4})\s+(\d{2}):(\d{2})/.exec(String(w || '')); return m ? m[3] + m[2] + m[1] + m[4] + m[5] : ''; };
    let lama = {}; try { lama = JSON.parse(fs.readFileSync(D(dir + 'bulan.json'), 'utf8')) || {}; } catch (e) {}
    const gab = { ...lama };
    for (const [ym, v] of Object.entries(bl)) { if (!gab[ym] || tsB(gab[ym].ts) <= tsB(v.ts)) gab[ym] = v; else console.log('Bulan ' + ym + ' di server lebih lama dari berkas situs: tidak menimpa.'); }
    const urut = {}; Object.keys(gab).sort().forEach(k => { urut[k] = gab[k]; });
    if (writeIfChanged(dir + 'bulan.json', JSON.stringify(urut))) changed.push(dir + 'bulan.json');
  }

  const il = out.ilaspp && out.ilaspp.ilaspp;
  if (il && il.rows && Object.keys(il.rows).length && writeIfChanged(dir + 'ilaspp.json', JSON.stringify(il))) changed.push(dir + 'ilaspp.json');
  const ut = out.uptup && out.uptup.uptup;
  if (ut && (ut.up || ut.tup || ut.rw) && writeIfChanged(dir + 'uptup.json', JSON.stringify(ut))) changed.push(dir + 'uptup.json');
  const ra = out.rpd && out.rpd.rpd;
  if (ra && ra.sat && writeIfChanged(dir + 'rpd.json', JSON.stringify(ra))) changed.push(dir + 'rpd.json');

  /* berkas bawaan: folder tahun memakai salinan milik data/ */
  if (dir) for (const f of ['base.json', 'paparan-aset.txt']) if (!fs.existsSync(D(dir + f))) { fs.copyFileSync(D(f), D(dir + f)); changed.push(dir + f); }
  const h = {
    base: sha(fs.readFileSync(D(dir + 'base.json'), 'utf8')),
    paparan: sha(fs.readFileSync(D(dir + 'paparan-aset.txt'), 'utf8'))
  };
  const manifest = {
    ver: v0.ver, sec: v0.sec, h,
    hasServerData: !!out.dataset.hasServerData, sig: out.dataset.sig || '',
    history: out.history.history || []
  };
  if (writeIfChanged(dir + 'manifest.json', JSON.stringify(manifest))) changed.push(dir + 'manifest.json');
  const ds = out.dataset.dataset;
  if (tahun && out.dataset.hasServerData && ds && (ds.rows || []).length) TAHUN_ISI.push(tahun);
  console.log(JSON.stringify({ tahun: tahun || '(server lama)', folder: 'data/' + dir, berubah: changed, versi: v0.ver, baris: ds ? ds.rows.length : 0, satker: ds ? ds.SAT.length : 0 }));
}

(async () => {
  fs.mkdirSync(path.join(ROOT, 'data'), { recursive: true });
  /* Server per tahun menjawab action=tahun; server lama (satu tahun) tidak → perilaku lama: hanya data/. */
  let info = null;
  try { info = await get({ action: 'tahun' }); } catch (e) { info = null; }
  if (!info || !Array.isArray(info.ada)) { await tarikTahun(0, ''); return; }
  /* Tahun dari server menjadi nama folder: hanya bilangan bulat 2020-2035 yang diterima (sama dengan batas di Situs.gs). */
  const sah = info.ada.filter(t => Number.isInteger(t) && t >= 2020 && t <= 2035);
  if (sah.length !== info.ada.length) console.log('Ada tahun tidak valid dari server: diabaikan.');
  const daftar = [...new Set([T_AKTIF, ...sah])].sort();
  for (const t of daftar) {
    const dir = t === T_AKTIF ? '' : t + '/';
    /* tahun tanpa data di server dan tanpa folder di situs: lewati (adaptor menampilkan kosong) */
    if (t !== T_AKTIF && !sah.includes(t)) continue;
    await tarikTahun(t, dir);
  }
  if (TAHUN_ISI.length) writeIfChanged('tahun.js', 'window.DSB_TAHUN_ISI=' + JSON.stringify(TAHUN_ISI.sort()) + ';\n');
})().catch(e => { console.error('GAGAL: ' + e.message); process.exit(1); });
