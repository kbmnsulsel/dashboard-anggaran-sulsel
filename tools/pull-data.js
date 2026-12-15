#!/usr/bin/env node
/* ============================================================================
 * pull-data.js — Menarik data PUBLIK dari REST API Apps Script → data/*.json
 *
 *   node tools/pull-data.js [--api https://script.google.com/macros/s/XXXX/exec]
 *
 * Tanpa kredensial apa pun (hanya endpoint GET publik). Berkas hanya ditulis bila
 * isinya berubah, sehingga `git diff` kosong bila tidak ada data baru.
 * Pengaman: gagal (tanpa menimpa) bila server membalas galat, dataset kosong, atau
 * data pejabat (KPA/Bendahara/PPSPM/NPWP/email) tidak kosong.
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
function kpaBersih(adk) {
  for (const [k, v] of Object.entries(adk || {})) {
    const p = v && v.kpa; if (!p) continue;
    for (const f of ['kpa', 'bendahara', 'ppspm', 'npwp', 'email']) if (p[f]) throw new Error('Data pejabat tidak kosong pada ADK ' + k + '.' + f + ' — dibatalkan');
  }
}
function writeIfChanged(file, text) {
  const p = D(file);
  const old = fs.existsSync(p) ? fs.readFileSync(p, 'utf8') : null;
  if (old === text) return false;
  fs.writeFileSync(p, text); return true;
}

(async () => {
  fs.mkdirSync(path.join(ROOT, 'data'), { recursive: true });
  let v0 = await get({ action: 'ver' });
  const out = {};
  for (const n of ['dataset', 'adk', 'shat3', 'monthly', 'pnbp', 'history']) out[n] = await get({ action: 'live', name: n, v: v0.ver[n] });
  const v1 = await get({ action: 'ver' });
  if (JSON.stringify(v1.ver) !== JSON.stringify(v0.ver)) { console.log('Data berubah saat ditarik; ulangi satu kali.'); v0 = v1; for (const n of Object.keys(out)) out[n] = await get({ action: 'live', name: n, v: v0.ver[n] }); }

  /* pengaman */
  if (!out.dataset.hasServerData || !out.dataset.dataset || !(out.dataset.dataset.rows || []).length) {
    if (fs.existsSync(D('dataset.json')) && JSON.parse(fs.readFileSync(D('dataset.json'), 'utf8')).hasServerData) throw new Error('Server membalas dataset kosong padahal sebelumnya ada — tidak menimpa');
  }
  kpaBersih(out.adk.adk);

  let changed = [];
  const files = { dataset: 'dataset.json', adk: 'adk.json', shat3: 'shat3.json', monthly: 'monthly.json', pnbp: 'pnbp.json' };
  for (const [n, f] of Object.entries(files)) if (writeIfChanged(f, JSON.stringify(out[n]))) changed.push(f);

  const h = {
    base: sha(fs.readFileSync(D('base.json'), 'utf8')),
    adkbase: sha(fs.readFileSync(D('adk-base.json'), 'utf8')),
    paparan: sha(fs.readFileSync(D('paparan-aset.txt'), 'utf8'))
  };
  const manifest = {
    ver: v0.ver, sec: v0.sec, h,
    hasServerData: !!out.dataset.hasServerData, sig: out.dataset.sig || '',
    history: out.history.history || []
  };
  if (writeIfChanged('manifest.json', JSON.stringify(manifest))) changed.push('manifest.json');
  const ds = out.dataset.dataset;
  console.log(JSON.stringify({
    berubah: changed, versi: v0.ver, baris: ds ? ds.rows.length : 0, satker: ds ? ds.SAT.length : 0,
    ukuranKB: Object.fromEntries(['dataset.json', 'adk.json', 'manifest.json'].map(f => [f, Math.round(fs.statSync(D(f)).size / 1024)]))
  }));
})().catch(e => { console.error('GAGAL: ' + e.message); process.exit(1); });
