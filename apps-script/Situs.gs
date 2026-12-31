/* =====================================================================
 * Situs.gs — API situs GitHub Pages, data DISIMPAN PER TAHUN ANGGARAN
 * ---------------------------------------------------------------------
 * Melayani protokol yang dipakai adaptor.js dan tools/pull-data.js:
 *   POST text/plain {fn, args, tahun}      → {success, data, message}
 *   GET  ?action=ver|live|tahun|compare|baseline|ping&tahun=YYYY
 * Berkas ini satu-satunya kode di project server dashboard. Aplikasi admin lama ada di project
 * "Dashboard Anggaran Backend"; jangan digabung lagi ke sini. Izin project: appsscript.json.
 *
 * Penyimpanan: Google Drive, folder "Data Situs Dashboard Anggaran"/<tahun>/
 *   dataset.json.gz, adk.json.gz, shat3.json.gz, monthly.json.gz,
 *   pnbp.json.gz, akrual.json.gz, kontrak.json.gz, pok.json.gz, bulan.json.gz, ilaspp.json.gz, uptup.json.gz, rpd.json.gz (arsip dan kunci RPD), history.json.gz, snap_<id>.json.gz, raw/ (Excel asli)
 *   bulan = realisasi SP2D kumulatif akhir tiap bulan per satker & sub komponen (untuk kolom Periode Lalu/Ini)
 * Versi tiap data: Script Property SV_<tahun> (JSON).
 * Catatan perubahan (siapa mengubah apa): folder "catatan", hanya dilayani kepada Operator. Nama Operator jangan
 * ditulis ke history, karena history ikut terbit di situs dan repository publik.
 *
 * Rahasia hanya di Script Properties (tidak ada di kode ini):
 *   SITUS_SECRET   kunci tanda tangan token (dibuat otomatis)
 *   SITUS_OP_HASH, SITUS_OP_SALT   hash kode Pengelola (dibuat oleh pasangKodeOperator)
 *   SITUS_OP_KUAT  '1' bila kode Pengelola memenuhi sit_kodeKuat_ (diisi otomatis)
 *   SITUS_OPERATOR daftar Operator { nomor: { n: nama, s: salt, h: hash kode, v: versi sesi, b: waktu dibuat } }
 *   SITUS_GEN      nomor generasi sesi (logoutAllOperators menaikkannya)
 *   SITUS_CABUT    sesi yang sudah keluar { nomor sesi: waktu berakhir }; dibersihkan sendiri
 * Pengaturan (boleh diubah di Script Properties):
 *   SITUS_TAHUN_AKTIF  tahun bawaan bila klien tidak mengirim tahun (bawaan 2027)
 *   SITUS_FOLDER_ID    folder Drive induk (dibuat otomatis)
 *
 * Fungsi yang dijalankan sendiri dari editor:
 *   pasangKodeOperator()  — isi Script Property KODE_OPERATOR_BARU dulu
 *   imporData2026()       — salin data 2026 dari situs ke server ini (sekali)
 *   cekSitus()            — ringkasan isi server per tahun (tanpa rahasia)
 *
 * JANGAN menambahkan halaman HTML (HtmlService) ke project ini. Dengan halaman HTML, setiap fungsi
 * tanpa garis bawah di akhir namanya, termasuk ketiga fungsi di atas, dapat dipanggil pengunjung lewat
 * google.script.run tanpa Kode Operator. Server ini cukup membalas JSON.
 * ===================================================================== */

var SITUS_TAHUN_AKTIF_BAWAAN = 2027;
var SITUS_TAHUN_MIN = 2020, SITUS_TAHUN_MAX = 2035;
var SITUS_URL_SITUS = 'https://kbmnsulsel.github.io/dashboard-anggaran-sulsel/';
var SITUS_NAMA = ['dataset', 'adk', 'shat3', 'monthly', 'pnbp', 'history', 'akrual', 'kontrak', 'pok', 'bulan', 'ilaspp', 'uptup', 'rpd'];
var SITUS_SESI_JAM = 12;
var SITUS_MAKS_SNAP = 40;
var SITUS_TZ = 'Asia/Makassar';

/* ---------- Script Properties ---------- */
var _SIT_P = null;
function sit_props_() { return PropertiesService.getScriptProperties(); }
function sit_prop_(k, def) {
  if (!_SIT_P) _SIT_P = sit_props_().getProperties();
  var v = _SIT_P[k];
  return v === undefined || v === null || v === '' ? (def === undefined ? '' : def) : v;
}
function sit_setProp_(k, v) { if (!_SIT_P) _SIT_P = sit_props_().getProperties(); _SIT_P[k] = String(v); sit_props_().setProperty(k, String(v)); }

/* ---------- Tahun ---------- */
function sit_tahunAktif_() {
  var t = Number(sit_prop_('SITUS_TAHUN_AKTIF', SITUS_TAHUN_AKTIF_BAWAAN));
  return t >= SITUS_TAHUN_MIN && t <= SITUS_TAHUN_MAX ? t : SITUS_TAHUN_AKTIF_BAWAAN;
}
function sit_tahun_(v) {
  if (v === undefined || v === null || v === '') return sit_tahunAktif_();
  var t = Number(v);
  if (!(t >= SITUS_TAHUN_MIN && t <= SITUS_TAHUN_MAX) || Math.floor(t) !== t) throw sit_galat_('VALIDATION', 'Tahun anggaran tidak valid: ' + v);
  return t;
}
/* Riwayat TUP dari Daftar SP2D per Satker: d = { jenis: 'rw', sat: { kode: { ts, n } }, rows: [...], meta: { src } }.
   sat memuat satker yang berkasnya dibaca (ts waktu unduh, n jumlah SPM di berkas), termasuk yang tidak punya TUP.
   Baris: k kode satker, no nomor SPM, tg tanggal SP2D, j 'T' (TUP) atau 'G' (GTUP Nihil), s sumber dana (boleh kosong), n nilai SPM.
   Hanya satker yang dikirim yang diganti; satker lain, UP, dan TUP tetap. */
function sit_simpanRiwayatTup_(t, d) {
  var N = 'Riwayat TUP', obj = function (o) { return !!o && typeof o === 'object' && !Array.isArray(o); };
  if (!obj(d.sat) || !Array.isArray(d.rows)) return sit_gagal_(N + ' tidak valid.', 'VALIDATION');
  var kode = Object.keys(d.sat);
  if (!kode.length || kode.length > 100 || d.rows.length > 5000) return sit_gagal_(N + ' kosong atau terlalu banyak baris.', 'VALIDATION');
  sit_cekUkuran_(d, 1, N);
  var sat = {}, ada = {};
  kode.forEach(function (k) {
    var o = d.sat[k];
    if (!/^\d{6}$/.test(k) || !obj(o) || typeof o.ts !== 'string' || !/^\d{1,2}-\d{1,2}-\d{4}/.test(o.ts) || !sit_angka_(o.n) || o.n < 1 || o.n > 50000 || Math.floor(o.n) !== o.n)
      throw sit_galat_('VALIDATION', N + ' satker ' + String(k).slice(0, 10) + ' tidak valid. Data tidak diubah.');
    sit_cekTahunData_(o.ts, t, N);
    sat[k] = { ts: o.ts.slice(0, 40), n: o.n };
  });
  var rows = d.rows.map(function (r, i) {
    var sah = obj(r) && Object.prototype.hasOwnProperty.call(sat, String(r.k)) && typeof r.no === 'string' && /^\d{5}[A-Z]?$/.test(r.no) && (r.j === 'T' || r.j === 'G') &&
      typeof r.s === 'string' && /^(RM|PNBP|PLN|)$/.test(r.s) && sit_angka_(r.n) && r.n > 0 && r.n <= 1e12 && Math.floor(r.n) === r.n &&
      typeof r.tg === 'string' && /^20\d{2}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/.test(r.tg);
    if (!sah) throw sit_galat_('VALIDATION', N + ' baris ke-' + (i + 1) + ' tidak valid. Data tidak diubah.');
    if (Number(r.tg.slice(0, 4)) !== Number(t)) throw sit_galat_('TAHUN_BEDA', N + ' memuat tanggal ' + r.tg + ', bukan milik tahun ' + t + '. Data tidak diubah.');
    if (ada[r.k + r.no]) throw sit_galat_('VALIDATION', N + ' memuat SPM ' + r.no + ' satker ' + r.k + ' lebih dari sekali. Data tidak diubah.');
    ada[r.k + r.no] = 1;
    return { k: String(r.k), no: r.no, tg: r.tg, j: r.j, s: r.s, n: r.n };
  });
  var urut = function (s) { var m = /(\d{1,2})-(\d{1,2})-(\d{4})(?:\s+(\d{1,2}):(\d{2}))?/.exec(s) || []; return [m[3], m[2], m[1], m[4], m[5]].map(function (x) { return ('0000' + (x || '')).slice(-4); }).join(''); };
  return sit_kunci_(function () {
    var lama = sit_baca_(t, 'uptup') || {}, L = lama.rw || { sat: {}, rows: [] }, S = {}, ts = '';
    Object.keys(L.sat || {}).forEach(function (k) { S[k] = L.sat[k]; });
    kode.forEach(function (k) { S[k] = sat[k]; });
    Object.keys(S).forEach(function (k) { if (!ts || urut(S[k].ts) > urut(ts)) ts = S[k].ts; });
    var semua = (L.rows || []).filter(function (r) { return !Object.prototype.hasOwnProperty.call(sat, r.k); }).concat(rows);
    semua.sort(function (a, b) { return a.k < b.k ? -1 : a.k > b.k ? 1 : a.tg < b.tg ? -1 : a.tg > b.tg ? 1 : a.no < b.no ? -1 : 1; });
    var baru = { up: lama.up || null, tup: lama.tup || null, rw: { sat: S, rows: semua, meta: { src: String((d.meta || {}).src || '').slice(0, 200), ts: ts, count: semua.length } } };
    sit_tulis_(t, 'uptup', baru); sit_naikVersi_(t, 'uptup');
    return sit_ok_({ uptup: baru });
  });
}
/** Tolak berkas yang tanggalnya tidak ada atau bukan milik tahun anggaran tujuan. Data Januari–Maret tahun berikutnya (laporan akhir) diterima. */
function sit_cekTahunData_(teks, tahun, jenis) {
  teks = String(teks || '');
  var cocok = function (th, b) { return th === tahun || (th === tahun + 1 && b >= 1 && b <= 3); };
  var y = 0, bln = 0, m = /(\d{1,2})[-\/.](\d{1,2})[-\/.](\d{4})/.exec(teks);
  if (m) { y = Number(m[3]); bln = Number(m[2]); }
  else if ((m = /(\d{4})[-\/.](\d{1,2})[-\/.](\d{1,2})/.exec(teks))) { y = Number(m[1]); bln = Number(m[2]); }
  else if ((m = /\b(20\d{2})\b/.exec(teks))) {
    y = Number(m[1]);
    var nb = /\b(jan|feb|mar|apr|mei|may|jun|jul|agu|aug|sep|okt|oct|nov|des|dec)/i.exec(teks);
    if (nb) bln = { jan: 1, feb: 2, mar: 3, apr: 4, mei: 5, may: 5, jun: 6, jul: 7, agu: 8, aug: 8, sep: 9, okt: 10, oct: 10, nov: 11, des: 12, dec: 12 }[nb[1].toLowerCase()];
  }
  else if ((m = /(?:^|\D)(\d{1,2})[-\/.](\d{1,2})[-\/.](\d{2})(?!\d)/.exec(teks))) {
    /* Tahun dua angka: 29-12-26, atau 26-12-29 yang terpotong dari 2026-12-29. */
    y = 2000 + Number(m[3]); bln = Number(m[2]);
    if (cocok(2000 + Number(m[1]), bln)) return;
  }
  if (!y) throw sit_galat_('VALIDATION', 'Tanggal ' + jenis + ' tidak terbaca pada berkas, sehingga tidak dapat dipastikan milik tahun ' + tahun + '. Unduh ulang berkasnya. Data tidak diubah.');
  if (cocok(y, bln)) return;
  throw sit_galat_('TAHUN_BEDA', jenis + ' bertanggal tahun ' + y + ', sedangkan tahun yang dipilih ' + tahun + '. Pilih tahun ' + y + ' di dashboard, lalu unggah ulang.');
}

/* ---------- Galat & amplop respons ---------- */
function sit_galat_(code, msg) { var e = new Error(msg); e.code = code; return e; }
function sit_ok_(data, msg) { return { success: true, data: data, message: msg || 'OK' }; }
function sit_gagal_(msg, code) { return { success: false, message: msg, data: { code: code || 'ERROR' } }; }

/* ---------- Penyimpanan Drive (gzip) ---------- */
/* Folder hanya dibuat saat menyimpan (buat = true, di dalam sit_kunci_). Saat membaca, folder yang belum ada berarti belum ada data. */
var _SIT_FOLDER = {};
function sit_folderInduk_(buat) {
  if (_SIT_FOLDER.induk) return _SIT_FOLDER.induk;
  var id = sit_prop_('SITUS_FOLDER_ID'), f = null;
  if (id) {
    /* Folder sudah tercatat tetapi gagal dibuka (mis. Drive terganggu): berhenti. Jangan membuat folder baru, karena semua data akan tampak kosong. */
    try { f = DriveApp.getFolderById(id); }
    catch (e) { throw sit_galat_('DRIVE', 'Folder data di Google Drive belum bisa dibuka. Coba lagi beberapa menit lagi. Data tidak diubah.'); }
  } else {
    if (!buat) return null;
    f = DriveApp.createFolder('Data Situs Dashboard Anggaran'); sit_setProp_('SITUS_FOLDER_ID', f.getId());
  }
  return (_SIT_FOLDER.induk = f);
}
function sit_sub_(induk, nama, buat) {
  if (!induk) return null;
  var it = induk.getFoldersByName(nama);
  return it.hasNext() ? it.next() : (buat ? induk.createFolder(nama) : null);
}
function sit_folder_(tahun, buat) {
  var k = 't' + tahun;
  if (!_SIT_FOLDER[k]) _SIT_FOLDER[k] = sit_sub_(sit_folderInduk_(buat), String(tahun), buat);
  return _SIT_FOLDER[k];
}
function sit_berkas_(folder, nama) {
  if (!folder) return [];
  var it = folder.getFilesByName(nama), out = [];
  while (it.hasNext()) out.push(it.next());
  out.sort(function (a, b) { return b.getLastUpdated().getTime() - a.getLastUpdated().getTime(); });
  return out;
}
function sit_ambilGz_(tahun, nama) {
  var f = sit_berkas_(sit_folder_(tahun), nama + '.json.gz')[0];
  return f ? f.getBlob().setContentType('application/x-gzip') : null;
}
function sit_bukaGz_(blob) { return JSON.parse(Utilities.ungzip(blob).getDataAsString('UTF-8')); }
function sit_baca_(tahun, nama) {
  var gz = sit_ambilGz_(tahun, nama);
  return gz ? sit_bukaGz_(gz) : null;
}
function sit_tulis_(tahun, nama, obj) {
  var folder = sit_folder_(tahun, true), fn = nama + '.json.gz';
  var lama = sit_berkas_(folder, fn);
  var gz = Utilities.gzip(Utilities.newBlob(JSON.stringify(obj), 'application/json', nama + '.json'), fn);
  folder.createFile(gz);
  lama.forEach(function (f) { try { f.setTrashed(true); } catch (e) {} });
}
function sit_hapus_(tahun, nama) {
  sit_berkas_(sit_folder_(tahun), nama + '.json.gz').forEach(function (f) { try { f.setTrashed(true); } catch (e) {} });
}

/* ---------- Versi per tahun ---------- */
function sit_versi_(tahun) {
  var v = {}; try { v = JSON.parse(sit_prop_('SV_' + tahun, '{}')) || {}; } catch (e) { v = {}; }
  var out = {}; SITUS_NAMA.forEach(function (n) { out[n] = String(v[n] || '0'); });
  return out;
}
function sit_naikVersi_(tahun, nama) {
  var v = sit_versi_(tahun), t = Date.now();
  [].concat(nama).forEach(function (n) { v[n] = String(t); });
  sit_setProp_('SV_' + tahun, JSON.stringify(v));
  return v;
}
function sit_tahunAda_() {
  if (!_SIT_P) _SIT_P = sit_props_().getProperties();
  var out = [];
  Object.keys(_SIT_P).forEach(function (k) {
    var m = /^SV_(\d{4})$/.exec(k); if (!m) return;
    var v = sit_versi_(Number(m[1]));
    if (SITUS_NAMA.some(function (n) { return v[n] !== '0'; })) out.push(Number(m[1]));
  });
  return out.sort();
}

/* ---------- Baca untuk umum, lewat cache ----------
 * Permintaan tanpa login tidak membuka Drive berulang kali, supaya kuota Apps Script tidak habis oleh orang luar.
 * Kunci cache memuat versi data, jadi unggahan baru langsung terbaca. Proses simpan tetap memakai sit_baca_ (langsung dari Drive).
 * Cache yang hilang atau rusak tidak berbahaya: data dibaca lagi dari Drive. */
var SITUS_CACHE_DETIK = 600, SITUS_CACHE_POTONG = 90000, SITUS_CACHE_MAKS = 15;
function sit_bacaUmum_(tahun, nama) {
  var c = CacheService.getScriptCache(), ver = sit_versi_(tahun)[nama], k = ['U', tahun, nama, ver].join('|'), i;
  try {
    var n = c.get(k);
    if (n === '-') return null;
    if (Number(n) > 0) {
      var ks = []; for (i = 0; i < Number(n); i++) ks.push(k + '|' + i);
      var ada = c.getAll(ks);
      if (ks.every(function (x) { return ada[x]; })) return sit_bukaGz_(Utilities.newBlob(Utilities.base64Decode(ks.map(function (x) { return ada[x]; }).join('')), 'application/x-gzip', nama + '.json.gz'));
    }
  } catch (e) { /* cache tidak terbaca: lanjut ke Drive */ }
  var gz = sit_ambilGz_(tahun, nama);
  if (!gz) {
    /* Hanya data yang memang belum pernah diunggah yang dicatat kosong. */
    if (ver === '0') try { c.put(k, '-', SITUS_CACHE_DETIK); } catch (e) {}
    return null;
  }
  try {
    var teks = Utilities.base64Encode(gz.getBytes()), jml = Math.ceil(teks.length / SITUS_CACHE_POTONG), isi = {};
    if (jml <= SITUS_CACHE_MAKS) {
      for (i = 0; i < jml; i++) isi[k + '|' + i] = teks.slice(i * SITUS_CACHE_POTONG, (i + 1) * SITUS_CACHE_POTONG);
      c.putAll(isi, SITUS_CACHE_DETIK); c.put(k, String(jml), SITUS_CACHE_DETIK);
    }
  } catch (e) { /* gagal menyimpan ke cache tidak mengganggu pembacaan */ }
  return sit_bukaGz_(gz);
}
function sit_datasetUmum_(tahun) { return sit_datasetSah_(sit_bacaUmum_(tahun, 'dataset')); }
function sit_riwayatUmum_(tahun) { var h = sit_bacaUmum_(tahun, 'history'); return Array.isArray(h) ? h : []; }
/** Total per satker satu versi riwayat. Nomor yang tidak ada di riwayat ditolak tanpa membuka Drive. */
function sit_ringkasVersi_(tahun, id) {
  var aktif = id === '__ACTIVE__';
  if (!aktif && !sit_riwayatUmum_(tahun).some(function (h) { return h.id === id && h.hasSnap !== false; })) return null;
  var c = CacheService.getScriptCache(), k = ['R', tahun, aktif ? 'aktif-' + sit_versi_(tahun).dataset : id].join('|');
  try { var ada = c.get(k); if (ada) return JSON.parse(ada); } catch (e) {}
  var ds = aktif ? sit_datasetUmum_(tahun) : sit_bacaVersi_(tahun, id);
  if (!ds) return null;
  var o = { sat: sit_totalSatker_(ds), ts: (ds.meta || {}).ts || '' };
  try { c.put(k, JSON.stringify(o), SITUS_CACHE_DETIK); } catch (e) {}
  return o;
}

/* ---------- Kunci tulis ---------- */
function sit_kunci_(fn) {
  var l = LockService.getScriptLock();
  if (!l.tryLock(30000)) throw sit_galat_('BUSY', 'Server sedang menyimpan data lain. Coba lagi sebentar.');
  _SIT_P = null; /* baca ulang Script Properties: simpanan lain bisa selesai selagi menunggu kunci */
  try { return fn(); } finally { l.releaseLock(); }
}

/* ---------- Operator: hash kode, token bertanda tangan ---------- */
function sit_hash_(kode, salt) {
  var h = String(kode);
  for (var i = 0; i < 300; i++) h = Utilities.base64Encode(Utilities.computeHmacSha256Signature(h + salt, salt));
  return h;
}
function sit_sama_(a, b) {
  a = String(a); b = String(b);
  if (a.length !== b.length) return false;
  var r = 0; for (var i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return r === 0;
}
function sit_secret_() {
  var s = sit_prop_('SITUS_SECRET');
  if (!s) { s = Utilities.getUuid() + Utilities.getUuid(); sit_setProp_('SITUS_SECRET', s); }
  return s;
}
function sit_ttd_(payload) {
  return Utilities.base64EncodeWebSafe(Utilities.computeHmacSha256Signature(payload, sit_secret_())).replace(/=+$/, '');
}
function sit_punya_(o, k) { return Object.prototype.hasOwnProperty.call(o, k); }
/** Token sesi untuk Pengelola (id kosong) atau satu Operator. */
function sit_buatToken_(id) {
  /* generasi . nomor sesi . waktu berakhir . pemilik . tanda tangan */
  var payload = [sit_prop_('SITUS_GEN', '1'), Utilities.getUuid().replace(/-/g, '').slice(0, 16), Date.now() + SITUS_SESI_JAM * 36e5, id ? id + '-' + sit_daftarOp_()[id].v : SITUS_PENGELOLA].join('.');
  return payload + '.' + sit_ttd_(payload);
}
/** Pemilik sesi: { id, n: nama, utama: Pengelola atau bukan }; null bila token tidak berlaku. */
function sit_pemilik_(tok) {
  var p = String(tok || '').split('.');
  if (p.length !== 5) return null;
  if (!sit_sama_(sit_ttd_(p.slice(0, 4).join('.')), p[4])) return null;
  if (p[0] !== sit_prop_('SITUS_GEN', '1')) return null;
  if (!(Number(p[2]) > Date.now())) return null;
  if (sit_punya_(sit_dicabut_(), p[1])) return null;
  if (p[3] === SITUS_PENGELOLA) return { id: '', n: 'Pengelola', utama: true };
  /* Operator yang dicabut atau berganti kode: versi sesinya tidak cocok lagi. */
  var q = p[3].split('-'), d = sit_daftarOp_();
  return sit_punya_(d, q[0]) && d[q[0]].v === q[1] ? { id: q[0], n: d[q[0]].n, utama: false } : null;
}
function sit_tokenSah_(tok) { return !!sit_pemilik_(tok); }

/* ---------- Kode per Operator ----------
 * Kode dibuat acak oleh server (20 huruf/angka, 4 pertama = nomor Operator) dan hanya ditampilkan sekali; yang disimpan hash-nya. */
var SITUS_PENGELOLA = 'utama', SITUS_MAKS_OPERATOR = 25;
var SITUS_HURUF_KODE = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ'; /* tanpa 0, 1, I, O supaya tidak tertukar */
function sit_acak_(n) {
  var b = Utilities.computeHmacSha256Signature(Utilities.getUuid() + Utilities.getUuid(), sit_secret_()), o = '';
  for (var i = 0; i < n; i++) o += SITUS_HURUF_KODE.charAt(b[i] & 31);
  return o;
}
/** ubah = true: dipakai sebelum menyimpan. Daftar yang rusak tidak boleh tertimpa daftar kosong. */
function sit_daftarOp_(ubah) {
  try { var d = JSON.parse(sit_prop_('SITUS_OPERATOR') || '{}'); if (d && typeof d === 'object' && !Array.isArray(d)) return d; } catch (e) {}
  if (ubah) throw sit_galat_('ERROR', 'Daftar Operator di server tidak terbaca (Script Property SITUS_OPERATOR). Tidak ada yang diubah.');
  return {};
}
function sit_simpanDaftarOp_(d) { sit_setProp_('SITUS_OPERATOR', JSON.stringify(d)); }
/** Pasang kode baru untuk satu Operator; sesi lamanya ikut berakhir. Mengembalikan kode polos untuk ditampilkan sekali. */
function sit_pasangKodeOp_(o, id) {
  var kode = id + sit_acak_(16);
  o.s = Utilities.getUuid(); o.h = sit_hash_(kode, o.s); o.v = sit_acak_(8);
  return kode.match(/.{4}/g).join('-');
}
/** Nomor Operator pemilik kode ini, atau '' bila bukan kode Operator. */
function sit_cariKodeOp_(kode) {
  var k = String(kode || '').slice(0, 60).toUpperCase().replace(/[^A-Z0-9]/g, ''), id = k.slice(0, 4), d = sit_daftarOp_();
  return k.length === 20 && sit_punya_(d, id) && sit_sama_(sit_hash_(k, d[id].s), d[id].h) ? id : '';
}
function sit_daftarOpAman_() {
  var d = sit_daftarOp_();
  return Object.keys(d).map(function (id) { return { id: id, nama: d[id].n, dibuat: d[id].b || '' }; }).sort(function (a, b) { return a.nama < b.nama ? -1 : 1; });
}
function sit_namaOp_(v) {
  var n = String(v || '').replace(/\s+/g, ' ').trim();
  if (n.length < 2 || n.length > 40 || !/^[A-Za-z0-9 .,'()\/-]+$/.test(n) || !/[A-Za-z]/.test(n)) throw sit_galat_('VALIDATION', 'Nama Operator 2 sampai 40 karakter, berisi huruf, angka, spasi, atau tanda baca biasa.');
  return n;
}

/* ---------- Catatan perubahan (hanya untuk Operator) ---------- */
var SITUS_CATATAN = 'catatan', SITUS_MAKS_CATATAN = 500;
var _SIT_OP = null; /* pemilik sesi pada permintaan yang sedang berjalan */
var SITUS_CATAT = {
  saveUploadedDataset: ['Unggah SP2D', function (a) { return (a[0].meta || {}).ts; }],
  saveSp2dRawFile: ['Simpan berkas Excel SP2D', function (a) { return a[1]; }],
  restoreDefaultDataset: ['Kosongkan data SP2D'],
  activateHistoryDataset: ['Aktifkan SP2D versi lain', function (a, d) { return (d.dataset.meta || {}).ts; }],
  saveBulanSnapshot: ['Unggah SP2D akhir bulan', function (a) { return a[0].ym; }],
  saveShat3Fisik: ['Unggah Fisik SHAT', function (a) { return (a[0].meta || {}).ts; }],
  saveIlaspp: ['Unggah Fisik ILASPP', function (a) { return (a[0].meta || {}).ts; }],
  saveUpTup: ['Unggah UP dan TUP', function (a) { var d = a[0] || {}; return d.jenis === 'rw' ? 'Riwayat TUP ' + Object.keys(d.sat || {}).length + ' satker' : String(d.jenis).toUpperCase() + ' ' + (d.meta || {}).ts; }],
  savePnbp: ['Unggah PNBP', function (a) { return (a[0].meta || {}).waktu; }],
  saveMonthlyRealisasi: ['Unggah Realisasi per Bulan', function (a) { var m = a[0].meta || {}; return m.ts || m.waktu || m.uploadedAt; }],
  saveAkrual: ['Unggah Realisasi Akrual', function (a, d) { return d.waktu_unduh; }],
  saveKontrak: ['Unggah Kontrak', function (a, d) { return d.waktu_unduh; }],
  savePok: ['Unggah POK', function (a, d) { return d.satker + ' satker'; }],
  kunciRpd: ['Kunci RPD', function (a, d) { return 'Triwulan ' + d.triwulan + ', ' + d.satker + ' satker' + (d.ulang ? ' (dikunci ulang)' : ''); }],
  saveAdkBatch: ['Unggah ADK', function (a, d) { return d.saved + ' satker'; }],
  authTambahOperator: ['Tambah Operator', function (a, d) { return d.nama; }],
  authGantiKode: ['Buat kode baru Operator', function (a, d) { return d.nama; }],
  authCabutOperator: ['Cabut Operator', function (a, d) { return d.nama; }],
  changeOperatorCode: ['Ganti kode Pengelola'],
  logoutAllOperators: ['Cabut semua sesi']
};
/** Dicatat setelah perubahan berhasil disimpan. Gagal mencatat tidak membatalkan perubahan itu, tetapi terlihat di log Apps Script. */
function sit_catat_(fn, tahun, a, d) {
  var c = SITUS_CATAT[fn], op = _SIT_OP;
  try {
    var ket = c[1] ? String(c[1](a, d || {}) || '').slice(0, 80) : '';
    sit_kunci_(function () {
      var L = sit_baca_(SITUS_CATATAN, SITUS_CATATAN);
      L = Array.isArray(L) ? L : [];
      L.push({ w: sit_waktu_(), o: op.n, id: op.id, a: c[0], k: ket, t: /^(auth|change|logout)/.test(fn) ? 0 : tahun });
      sit_tulis_(SITUS_CATATAN, SITUS_CATATAN, L.slice(-SITUS_MAKS_CATATAN));
    });
  } catch (e) { console.error('Catatan perubahan gagal disimpan (' + fn + '): ' + ((e && e.message) || e)); }
}
function sit_dicabut_() { try { return JSON.parse(sit_prop_('SITUS_CABUT') || '{}') || {}; } catch (e) { return {}; } }
/** Cabut satu sesi. Catatan sesi yang sudah lewat waktunya dibuang; bila tetap terlalu banyak, semua sesi dicabut sekaligus. */
function sit_cabutSesi_(tok) {
  var p = String(tok).split('.'), lama = sit_dicabut_(), baru = {}, kini = Date.now();
  Object.keys(lama).forEach(function (k) { if (Number(lama[k]) > kini) baru[k] = lama[k]; });
  baru[p[1]] = Number(p[2]);
  if (Object.keys(baru).length > 150) { baru = {}; sit_setProp_('SITUS_GEN', String(Number(sit_prop_('SITUS_GEN', '1')) + 1)); }
  sit_setProp_('SITUS_CABUT', JSON.stringify(baru));
}
function sit_terpasang_() { return !!(sit_prop_('SITUS_OP_HASH') && sit_prop_('SITUS_OP_SALT')); }
function sit_keamanan_(tok) {
  var op = sit_terpasang_() ? sit_pemilik_(tok) : null, sah = !!op;
  var o = { authEnabled: true, authConfigured: sit_terpasang_(), hasAllowedEmails: false, authorized: sah, authMethod: sah ? 'token' : '', activeEmailMasked: sah ? 'Operator' : '' };
  if (sah) { o.nama = op.n; o.pengelola = op.utama; }
  return o;
}
function sit_wajibOperator_(tok) {
  if (!sit_terpasang_()) throw sit_galat_('AUTH_NOT_SETUP', 'Kode Operator belum dipasang di server. Jalankan pasangKodeOperator() di editor Apps Script.');
  _SIT_OP = sit_pemilik_(tok);
  if (!_SIT_OP) throw sit_galat_('AUTH_REQUIRED', 'Sesi Operator berakhir. Masukkan Kode Operator kembali.');
  return _SIT_OP;
}
function sit_wajibPengelola_(tok) {
  if (!sit_wajibOperator_(tok).utama) throw sit_galat_('FORBIDDEN', 'Hanya Pengelola yang dapat melakukan ini.');
}
function sit_cocokKode_(kode) {
  return sit_terpasang_() && sit_sama_(sit_hash_(String(kode || ''), sit_prop_('SITUS_OP_SALT')), sit_prop_('SITUS_OP_HASH'));
}
/** Kode Operator yang cukup kuat: min. 12 karakter, ada huruf dan angka, min. 6 karakter berbeda. */
function sit_kodeKuat_(kode) {
  kode = String(kode || '');
  var beda = {}; kode.split('').forEach(function (h) { beda[h] = 1; });
  return kode.length >= 12 && /[A-Za-z]/.test(kode) && /\d/.test(kode) && Object.keys(beda).length >= 6;
}
var SITUS_ATURAN_KODE = 'minimal 12 karakter, berisi huruf dan angka, dan memakai sedikitnya 6 karakter yang berbeda';
/** Periksa Kode Operator. Hasil null = benar; selain itu balasan gagal.
 * Kode kuat: tidak pernah dikunci, supaya orang luar tidak dapat menghalangi Operator; kode salah hanya dijawab makin lambat (maks. 2 detik).
 * Kode lama yang belum kuat: tetap dikunci 15 menit setelah 8 kode salah, karena masih mungkin ditebak. */
function sit_periksaKode_(kode) {
  var c = CacheService.getScriptCache(), kuat = sit_prop_('SITUS_OP_KUAT') === '1', n = 0;
  var hitung = function () { n = Number(c.get('sit_gagal') || 0); if (!kuat && n >= 8) return false; n++; c.put('sit_gagal', String(n), 900); return true; };
  /* Dihitung sebelum kode diperiksa dan di dalam kunci, supaya percobaan serentak tidak melewati batas. */
  if (!kuat && !sit_kunci_(hitung)) return sit_gagal_('Terlalu banyak percobaan gagal. Tunggu 15 menit.', 'AUTH_LOCKED');
  if (sit_cocokKode_(kode)) {
    c.remove('sit_gagal');
    if (!kuat && sit_kodeKuat_(kode)) sit_setProp_('SITUS_OP_KUAT', '1');
    return null;
  }
  if (kuat) hitung();
  Utilities.sleep(Math.min(2000, 250 * Math.pow(2, Math.min(n, 4) - 1)));
  return sit_gagal_('Kode Operator salah.', 'AUTH_FAILED');
}

/* ---------- Bantu data ---------- */
function sit_waktu_() { return Utilities.formatDate(new Date(), SITUS_TZ, 'dd-MM-yyyy HH:mm') + ' WITA'; }
function sit_sig_(ds) {
  if (!ds || !Array.isArray(ds.rows)) return '';
  var m = ds.meta || {};
  return [String(m.src || ''), String(m.ts || ''), ds.rows.length, Array.isArray(ds.SAT) ? ds.SAT.length : 0].join('|');
}
function sit_datasetSah_(d) { return d && Array.isArray(d.rows) && d.rows.length ? d : null; }
function sit_datasetAktif_(tahun) { return sit_datasetSah_(sit_baca_(tahun, 'dataset')); }
/* ---------- Snapshot realisasi bulanan (kolom Periode Lalu / Periode Ini menu Rincian) ----------
 * bulan = { 'YYYY-MM': { ts, src, w, s: { satker: { 'keg.kro.ro.komp.subkomp|akun|sd': realisasi } } } }
 * Satu entri per bulan data; diisi otomatis dari unggahan SP2D terbaru bulan itu. */
function sit_ymData_(ts) { var m = /(\d{1,2})-(\d{1,2})-(\d{4})/.exec(String(ts || '')); return m ? m[3] + '-' + ('0' + m[2]).slice(-2) : ''; }
function sit_tsAngka_(ts) { var m = /(\d{1,2})-(\d{1,2})-(\d{4})(?:\s+(\d{1,2}):(\d{2}))?/.exec(String(ts || '')); return m ? Number(m[3] + ('0' + m[2]).slice(-2) + ('0' + m[1]).slice(-2) + ('0' + (m[4] || 0)).slice(-2) + (m[5] || '00')) : 0; }
function sit_ringkasBulan_(ds) {
  var out = {};
  (ds.rows || []).forEach(function (r) {
    var sat = ds.SAT[r[0]] ? String(ds.SAT[r[0]][0]) : ''; if (!sat) return;
    var o = out[sat] || (out[sat] = {}), det = Array.isArray(r[7]) && r[7].length ? r[7] : null;
    var tambah = function (k, v) { v = Number(v) || 0; if (v) o[k] = (o[k] || 0) + v; };
    if (!det) { tambah(String(r[2]) + '.?.?|' + r[1] + '|' + r[3], r[6]); return; }
    det.forEach(function (c) {
      var s = String(c[0] || '').split('.'), sk = String(s[14] || '?').replace(/^0(?=.)/, '');
      tambah(String(r[2]) + '.' + (s[13] || '?') + '.' + sk + '|' + r[1] + '|' + r[3], c[3]);
    });
  });
  return out;
}
function sit_simpanBulan_(t, ym, isi, paksa) {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(ym)) return false;
  var b = sit_baca_(t, 'bulan') || {}, lama = b[ym];
  if (lama && !paksa && sit_tsAngka_(lama.ts) > sit_tsAngka_(isi.ts)) return false;
  b[ym] = isi; sit_tulis_(t, 'bulan', b); return true;
}

/* ---------- Pemeriksaan unggahan SP2D ----------
 * Satker dihitung dari baris data, bukan dari daftar SAT: situs menyalin daftar SAT lama ke setiap unggahan,
 * sehingga berkas yang hanya memuat 1 satker tetap membawa SAT 25 satker. */
function sit_satkerBaris_(ds) {
  var ada = {};
  ((ds && ds.rows) || []).forEach(function (r) { var s = ds.SAT && ds.SAT[r[0]]; if (s) ada[String(s[0])] = String(s[1] || ''); });
  return ada;
}
function sit_daftarKurang_(kurang) { return kurang.slice(0, 5).join(', ') + (kurang.length > 5 ? ', dan ' + (kurang.length - 5) + ' lainnya' : ''); }
/* ---------- Pemeriksaan kode & angka unggahan ----------
 * Kode hanya huruf, angka, dan . * / _ - spasi, supaya isi berkas tidak dapat berjalan sebagai HTML di browser pengunjung.
 * Situs (kodeAman di index.html) memeriksa hal yang sama. Kode yang belum terpetakan tetap diterima. */
function sit_kodeAman_(v) { return (typeof v === 'string' || typeof v === 'number') && /^[A-Za-z0-9 .*\/_-]{0,40}$/.test(String(v)); }
function sit_angka_(v) { return typeof v === 'number' && isFinite(v); }
function sit_cekKodeSp2d_(ds) {
  ds.SAT.forEach(function (s, i) {
    if (!Array.isArray(s) || !/^\d{1,10}$/.test(String(s[0]))) throw sit_galat_('VALIDATION', 'Kode satker tidak valid pada daftar satker ke-' + (i + 1) + '. Data aktif tidak diubah.');
  });
  ds.rows.forEach(function (r, i) {
    var sah = Array.isArray(r) && !!ds.SAT[r[0]] && sit_angka_(r[0]) && r.slice(1, 5).every(sit_kodeAman_) && sit_angka_(r[5]) && sit_angka_(r[6]);
    if (!sah) throw sit_galat_('VALIDATION', 'Kode atau angka tidak valid pada baris SP2D ke-' + (i + 1) + '. Data aktif tidak diubah.');
  });
}
function sit_cekKodePok_(kode, o) {
  var kunci = Object.keys(o.sk || {}).concat(Object.keys(o.vo || {}));
  if (!sit_kodeAman_(o.h || '') || !kunci.every(sit_kodeAman_)) throw sit_galat_('VALIDATION', 'Kode pada data POK satker ' + kode + ' tidak valid. Data aktif tidak diubah.');
  o.i.forEach(function (r, i) {
    var sah = Array.isArray(r) && r.slice(0, 8).concat([r[13] || '']).every(sit_kodeAman_) && r.slice(10, 13).every(sit_angka_);
    if (!sah) throw sit_galat_('VALIDATION', 'Kode atau angka tidak valid pada item POK ke-' + (i + 1) + ' satker ' + kode + '. Data aktif tidak diubah.');
  });
}
function sit_cekUkuran_(d, maksMB, jenis) {
  if (JSON.stringify(d).length > maksMB * 1024 * 1024) throw sit_galat_('VALIDATION', jenis + ' terlalu besar (maks ' + maksMB + ' MB).');
}
/** rows = { kode satker: nilai }; sah(nilai) memeriksa isi tiap satker. */
function sit_cekBarisSatker_(rows, jenis, sah) {
  var kode = rows && typeof rows === 'object' && !Array.isArray(rows) ? Object.keys(rows) : [];
  if (!kode.length) throw sit_galat_('VALIDATION', jenis + ' kosong.');
  kode.forEach(function (k) { if (!/^\d{5,8}$/.test(k) || !sah(rows[k])) throw sit_galat_('VALIDATION', jenis + ' satker ' + k.slice(0, 20) + ' tidak valid. Data tidak diubah.'); });
}
function sit_angkaKosong_(v) { return v === null || sit_angka_(v); }
function sit_tolakUsang_(jenis, kode) {
  throw sit_galat_('DATA_BERUBAH', jenis + ' di server sudah diperbarui sejak Anda membukanya (satker ' + sit_daftarKurang_(kode.sort()) + '). Simpan lagi, atau muat ulang halaman lalu unggah kembali. Data server tidak diubah.');
}
/** Akrual digabung di browser lalu dikirim utuh. Satker yang tidak sedang diunggah (di luar satker_diperbarui) tidak boleh hilang atau lebih lama daripada server. */
function sit_cekAkrualUsang_(baru, aktif) {
  if (!aktif || !Array.isArray(aktif.d16) || !Array.isArray(aktif.satker)) return;
  var ada = {}, unggah = {};
  baru.satker.forEach(function (s) { ada[String(s.kode)] = sit_tsAngka_(s.waktu); });
  (Array.isArray(baru.satker_diperbarui) ? baru.satker_diperbarui : []).forEach(function (k) { unggah[String(k)] = 1; });
  var usang = aktif.satker.filter(function (s) { var k = String(s.kode); return !(k in ada) || (!unggah[k] && ada[k] < sit_tsAngka_(s.waktu)); }).map(function (s) { return String(s.kode); });
  if (usang.length) sit_tolakUsang_('Data akrual', usang);
}
/** POK juga digabung di browser. o.w = waktu unggah tiap satker; situs tidak pernah mengirim w yang lebih lama daripada server. */
function sit_cekPokUsang_(baru, aktif) {
  if (!aktif || !aktif.sat) return;
  var lama = function (a, b) { return sit_tsAngka_(a.w) < sit_tsAngka_(b.w); };
  var usang = Object.keys(aktif.sat).filter(function (k) { return !baru.sat[k] || lama(baru.sat[k], aktif.sat[k]); });
  Object.keys(aktif.rev || {}).forEach(function (k) { if (baru.rev && baru.rev[k] && lama(baru.rev[k], aktif.rev[k]) && usang.indexOf(k) < 0) usang.push(k); });
  if (usang.length) sit_tolakUsang_('Data POK', usang);
}
/** Pagu efektif (jumlah − blokir) satker yang POK-nya baru diunggah harus sama dengan pagu SP2D aktif; aturan yang sama dengan situs. */
function sit_cekPaguPok_(baru, aktif, ds) {
  var pagu = {}; sit_totalSatker_(ds).forEach(function (s) { pagu[s.code] = (pagu[s.code] || 0) + s.p; });
  var efektif = function (o) { return o.i.reduce(function (j, r) { return j + r[11] - r[12]; }, 0); };
  Object.keys(baru.sat).forEach(function (k) {
    var ef = efektif(baru.sat[k]), lama = aktif && aktif.sat && aktif.sat[k];
    if (lama && lama.w === baru.sat[k].w && efektif(lama) === ef) return; /* tidak diunggah kali ini */
    if (!(k in pagu)) throw sit_galat_('PAGU_BEDA', 'Satker ' + k + ' belum ada di data SP2D server. Unggah SP2D dulu, lalu unggah lagi POK. Data tidak diubah.');
    if (Math.abs(ef - pagu[k]) >= 1) throw sit_galat_('PAGU_BEDA', 'Pagu POK satker ' + k + ' (' + ef + ') berbeda dengan pagu SP2D di server (' + pagu[k] + '). Unggah SP2D terbaru dulu, lalu unggah lagi POK. Data tidak diubah.');
  });
}
/** Tahun yang belum punya data SP2D: POK menjadi dasar pagu. Berkas POK tidak memuat tahun, jadi isinya dibandingkan dengan POK tahun
 *  sebelum dan sesudahnya (tahun yang sama serupa >= 88%, tahun berbeda <= 15%). Aturan yang sama dengan situs. */
function sit_cekPokAwal_(baru, aktif, t) {
  var kunci = function (r) { return r.slice(1, 9).join('|') + '|' + r[11]; }, lain = [t - 1, t + 1].map(function (y) {
    var p = y >= SITUS_TAHUN_MIN && y <= SITUS_TAHUN_MAX ? sit_baca_(y, 'pok') : null; return { y: y, sat: (p && p.sat) || {} };
  });
  Object.keys(baru.sat).forEach(function (k) {
    var o = baru.sat[k], l = aktif && aktif.sat && aktif.sat[k];
    if (l && l.w === o.w && l.h === o.h && l.i.length === o.i.length) return; /* tidak diunggah kali ini */
    if (/^A\d/.test(o.h || '')) throw sit_galat_('VALIDATION', 'Berkas satker ' + k + ' adalah usulan revisi (' + o.h + '), bukan POK berlaku. Data tidak diubah.');
    var a = /^B(\d+)$/.exec(o.h || ''), b = /^B(\d+)$/.exec((l && l.h) || '');
    if (a && b && Number(a[1]) < Number(b[1])) throw sit_galat_('DATA_LAMA', 'POK satker ' + k + ' versi ' + o.h + ' lebih lama dari ' + l.h + ' di server. Data tidak diubah.');
    lain.forEach(function (q) {
      var p = q.sat[k]; if (!p || !Array.isArray(p.i)) return;
      var ada = {}, n = 0; p.i.forEach(function (r) { ada[kunci(r)] = 1; }); o.i.forEach(function (r) { if (ada[kunci(r)] === 1) n++; });
      if (n / o.i.length >= 0.5) throw sit_galat_('TAHUN_BEDA', 'Isi POK satker ' + k + ' sama dengan POK tahun ' + q.y + ', sedangkan tahun yang dipilih ' + t + '. Data tidak diubah.');
    });
  });
}
/* ---------- Arsip RPD ----------
 * rpd.json.gz = { sat: { kode: [ { w, h, r } ] }, kunci: { "1".."4": { w, u, sat: { kode: { w, h, r } } } } }
 *   sat   = setiap RPD yang pernah berlaku per satker, dari yang paling lama. Ditambah sendiri saat savePok bila rencananya berubah.
 *   kunci = salinan RPD semua satker saat triwulan dikunci Pengelola; u = berapa kali dikunci ulang.
 *   w = waktu POK, h = kode versi POK, r = rencana per bulan per jenis belanja di luar blokir (sama dengan rpdEf di situs). */
var SITUS_MAKS_RPD = 60;
function sit_ringkasRpd_(o) {
  var R = {}; ['51', '52', '53'].forEach(function (j) { R[j] = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]; });
  o.i.forEach(function (r) {
    var j = String(r[6]).slice(0, 2), b = r[14], jm = Number(r[11]) || 0;
    if (!sit_punya_(R, j) || !Array.isArray(b)) return;
    var f = jm > 0 ? Math.max(0, jm - (Number(r[12]) || 0)) / jm : 1;
    for (var m = 0; m < 12; m++) R[j][m] += (Number(b[m]) || 0) * f;
  });
  Object.keys(R).forEach(function (j) { var k = 0, b = 0; R[j] = R[j].map(function (v) { k += v; var n = Math.round(k) - b; b += n; return n; }); });
  return { w: String(o.w || '').slice(0, 40), h: String(o.h || ''), r: R };
}
/** Tambahkan RPD baru ke arsip; RPD yang sedang berlaku ikut disimpan lebih dulu bila satker itu belum punya arsip. null bila tidak ada yang berubah. */
function sit_arsipRpd_(t, baru, aktif) {
  var A = sit_baca_(t, 'rpd') || {}, S = A.sat || {}, ubah = false, lama = (aktif && aktif.sat) || {};
  Object.keys(baru.sat).forEach(function (k) {
    var L = S[k] || [], n = sit_ringkasRpd_(baru.sat[k]);
    if (!L.length && lama[k]) { L.push(sit_ringkasRpd_(lama[k])); ubah = true; }
    if (!L.length || JSON.stringify(L[L.length - 1].r) !== JSON.stringify(n.r)) { L.push(n); ubah = true; }
    /* versi pertama selalu dipertahankan */
    S[k] = L.length > SITUS_MAKS_RPD ? [L[0]].concat(L.slice(1 - SITUS_MAKS_RPD)) : L;
  });
  return ubah ? { sat: S, kunci: A.kunci || {} } : null;
}

/** Tolak unggahan yang satkernya kurang dari data aktif atau datanya lebih lama. Kembali ke versi lama tetap bisa lewat Riwayat > Aktifkan. */
function sit_cekUnggahan_(baru, aktif) {
  if (!aktif) return;
  var sb = sit_satkerBaris_(baru), sa = sit_satkerBaris_(aktif);
  var kurang = Object.keys(sa).filter(function (k) { return !sb[k] && sb[k] !== ''; }).sort();
  if (kurang.length) throw sit_galat_('SATKER_KURANG', 'Berkas hanya memuat ' + Object.keys(sb).length + ' satker, sedangkan data aktif ' + Object.keys(sa).length + ' satker. Belum ada: ' + sit_daftarKurang_(kurang) + '. Unduh ulang SP2D untuk semua satker. Data aktif tidak diubah.');
  var tb = String((baru.meta || {}).ts || ''), ta = String((aktif.meta || {}).ts || ''), nb = sit_tsAngka_(tb), na = sit_tsAngka_(ta);
  if (na && !nb) throw sit_galat_('DATA_LAMA', 'Waktu unduh tidak terbaca pada berkas, sehingga tidak dapat dipastikan lebih baru dari data aktif (' + ta + '). Data aktif tidak diubah.');
  if (na && nb < na) throw sit_galat_('DATA_LAMA', 'Berkas ini diunduh ' + tb + ', lebih lama dari data aktif (' + ta + '). Data aktif tidak diubah. Untuk kembali ke versi lama, pakai Aktifkan pada Riwayat.');
}

function sit_riwayat_(tahun) { var h = sit_baca_(tahun, 'history'); return Array.isArray(h) ? h : []; }
function sit_totalSatker_(ds) {
  if (!ds || !Array.isArray(ds.SAT) || !Array.isArray(ds.rows)) return [];
  var m = ds.SAT.map(function (s) { return { code: String(s[0]), name: String(s[1]), p: 0, r: 0 }; });
  ds.rows.forEach(function (r) { var o = m[r[0]]; if (o) { o.p += Number(r[5] || 0); o.r += Number(r[6] || 0); } });
  return m;
}
function sit_snapAda_(tahun, id) { return !!sit_berkas_(sit_folder_(tahun), 'snap_' + id + '.json.gz')[0]; }
function sit_bacaVersi_(tahun, id) {
  if (id === '__ACTIVE__') return sit_datasetAktif_(tahun);
  if (!/^[A-Za-z0-9_-]{6,80}$/.test(String(id || ''))) return null;
  return sit_baca_(tahun, 'snap_' + id);
}

/* ---------- Penyamaran nama penyedia perorangan (data kontrak untuk umum) ----------
 * Yang tampil untuk umum hanya nama yang dikenali sebagai badan usaha; nama lain disamarkan. Jadi nama baru yang
 * belum dikenal ikut tersamar. Bila sebuah usaha ikut tersamar, tambahkan namanya ke SITUS_USAHA_DIKENAL.
 * Repository ini publik: jangan menulis nama orang di sini. Operator melihat nama lengkap lewat getKontrakLengkap. */
var SITUS_SAMAR = 'Nama disamarkan';
var SITUS_USAHA_BADAN = /(^|[^A-Z])(PT|CV|UD|TBK|PERSERO|PERUM|PERUMDA|BUMDES|KJSB|KOPERASI|YAYASAN|UNIVERSITAS|BANK|TOKO|HOTEL|KLINIK|APOTEK|RSUD)(?![A-Z])/;
var SITUS_USAHA_KATA = /(^|[^A-Z])(INDONESIA|MEDIA|MEDIALINK|DIGITAL|SYSTEM|INFORMASI|INFORMATIKA|SOLUSI|SOLUSINDO|SURVEY|SURVEI|GEO|GEOMETRI|GEOTEKNIK|KONSTRUKSI|KONSULTAN|CONSULTAMA|COMMUNICATION|COMNETS|NETWORKING|TELKOM|TELEKOMUNIKASI|DISTRIBUSI|DIAGNOSTIKA|KOMPUT[A-Z]*|TEKNO[A-Z]*|TECHNO[A-Z]*)(?![A-Z])/;
var SITUS_USAHA_DIKENAL = ['AERO VISI UTAMA', 'ALIF JAYA MANDIRI', 'AMANAH ABADI PEST', 'ANDALAN MAJU BERSAMA', 'CITA MULIA', 'CITRA PRAMITA SEJAHTERA', 'CITRA REKA GRAHA',
  'DAKARA INTER NASIONAL', 'DUNIA MAYA COMUNICA', 'DZARUNI JAYA SEMESTA', 'ELEXTRA', 'GERHANA TIRTA TRANS', 'GLOBAL PROFEX SYNERGY', 'INDO OTOGENIUS', 'INDOCARE PACIFIC',
  'KAPIMA RENCANATAMA', 'LIMAS KARYA', 'LIZZAZ TANGGUH SEJAHTERA', 'LONTARA USAHA CELEBES', 'MAMMINASA DECENG', 'MANDALA CIPTA', 'MULTI ADI GUNA', 'NASINDO KOMUNIKA', 'NIAGO',
  'PANTERO SELARAS UTAMA', 'PRODIA WIDYAHUSADA', 'PUTRADUTA BUANASENTOSA', 'RESOVITA SINERGI', 'RODA SAUDARA SULAWESI', 'SAFARI JAYA', 'SHASTA ADHIJAYA', 'SIMPUL KARYA',
  'SURYO PLANINDO', 'TIGA NUR PARE', 'TRICON', 'WINOLA UTAMA'];
/** Nama tanpa bentuk badan usaha, spasi, dan tanda baca: "PT. SERASI AUTORAYA" = "SERASI AUTO RAYA". */
function sit_intiNama_(v) { return String(v || '').toUpperCase().replace(/(^|[^A-Z])(PT|CV|UD|TBK|PERSERO)(?![A-Z])/g, '$1').replace(/[^A-Z0-9]/g, ''); }
/** Salinan data kontrak untuk umum. samar = jumlah baris yang namanya disamarkan; pull-data.js hanya menulis data yang punya tanda ini. */
function sit_samarKontrak_(k) {
  if (!k || !Array.isArray(k.rows)) return k;
  var kenal = {}, n = 0, o = {};
  SITUS_USAHA_DIKENAL.forEach(function (x) { kenal['n' + sit_intiNama_(x)] = 1; });
  k.rows.forEach(function (r) { if (r && SITUS_USAHA_BADAN.test(String(r.pny || '').toUpperCase())) kenal['n' + sit_intiNama_(r.pny)] = 1; });
  Object.keys(k).forEach(function (x) { o[x] = k[x]; });
  o.rows = k.rows.map(function (r) {
    var nm = String(r && r.pny || '').toUpperCase();
    if (!nm.trim() || /^PARA PENERIMA /.test(nm) || SITUS_USAHA_BADAN.test(nm) || SITUS_USAHA_KATA.test(nm) || kenal['n' + sit_intiNama_(nm)]) return r;
    var c = {}; Object.keys(r).forEach(function (x) { c[x] = r[x]; });
    c.pny = SITUS_SAMAR; n++;
    return c;
  });
  o.samar = n;
  return o;
}

/* ---------- Bentuk data "live" publik ---------- */
function sit_live_(tahun, nama) {
  if (nama === 'dataset') { var ds = sit_datasetUmum_(tahun); return { hasServerData: !!ds, dataset: ds, sig: sit_sig_(ds) }; }
  if (nama === 'adk') return { adk: {} }; /* ADK dapat memuat data pejabat: tidak dilayani untuk umum (getAdkDatasets, khusus Operator) */
  if (nama === 'shat3') return { fisik: sit_bacaUmum_(tahun, 'shat3') };
  if (nama === 'monthly') return { monthly: sit_bacaUmum_(tahun, 'monthly') };
  if (nama === 'pnbp') return { pnbp: sit_bacaUmum_(tahun, 'pnbp') };
  if (nama === 'history') return { history: sit_riwayatUmum_(tahun) };
  if (nama === 'akrual') return { akrual: sit_bacaUmum_(tahun, 'akrual') };
  if (nama === 'kontrak') return { kontrak: sit_samarKontrak_(sit_bacaUmum_(tahun, 'kontrak')) };
  if (nama === 'pok') return { pok: sit_bacaUmum_(tahun, 'pok') };
  if (nama === 'bulan') return { bulan: sit_bacaUmum_(tahun, 'bulan') };
  if (nama === 'ilaspp') return { ilaspp: sit_bacaUmum_(tahun, 'ilaspp') };
  if (nama === 'uptup') return { uptup: sit_bacaUmum_(tahun, 'uptup') };
  if (nama === 'rpd') return { rpd: sit_bacaUmum_(tahun, 'rpd') };
  throw sit_galat_('VALIDATION', 'Nama data tidak dikenal: ' + nama);
}

/* =====================================================================
 * Pintu masuk web app
 * ===================================================================== */
function doGet(e) {
  var p = (e && e.parameter) || {};
  return sit_balas_(situsGet_(p.action ? p : { action: 'ping' }));
}
function doPost(e) {
  var req = null;
  try { req = JSON.parse(e.postData.contents); } catch (x) { req = null; }
  if (!req || typeof req !== 'object') return sit_balas_(sit_gagal_('Format permintaan tidak valid.', 'VALIDATION'));
  return sit_balas_(situsPost_(req));
}
function sit_balas_(o) { return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON); }

/* =====================================================================
 * GET publik
 * ===================================================================== */
function situsGet_(p) {
  _SIT_P = null;
  try {
    var a = String(p.action || '');
    if (a === 'ping') return sit_ok_({ aplikasi: 'API Situs per tahun', aktif: sit_tahunAktif_() });
    if (a === 'tahun') return sit_ok_({ aktif: sit_tahunAktif_(), ada: sit_tahunAda_() });
    var tahun = sit_tahun_(p.tahun);
    if (a === 'ver') return sit_ok_({ tahun: tahun, ver: sit_versi_(tahun), sec: { authEnabled: true, authConfigured: sit_terpasang_(), hasAllowedEmails: false } });
    if (a === 'live') return sit_ok_(sit_live_(tahun, String(p.name || '')));
    if (a === 'compare') return sit_banding_(tahun, String(p.t || ''), String(p.p || ''));
    if (a === 'baseline') return sit_baseline_(tahun, String(p.id || ''));
    return sit_gagal_('Aksi tidak dikenal: ' + a, 'VALIDATION');
  } catch (e) {
    return sit_gagal_(String((e && e.message) || e), e && e.code);
  }
}

/* =====================================================================
 * POST {fn, args, tahun}
 * ===================================================================== */
var SITUS_FN = {
  /* --- baca --- */
  getInitialServerData: function (t, a) {
    var tok = a[0], csig = a[1], ds = sit_datasetUmum_(t), sig = sit_sig_(ds);
    var base = { configured: true, hasServerData: !!ds, history: sit_riwayatUmum_(t), info: { tahun: t }, security: sit_keamanan_(tok) };
    if (!ds) { base.dataset = null; return sit_ok_(base); }
    if (csig && String(csig) === sig) { base.dataset = null; base.unchanged = true; return sit_ok_(base, 'OK (data tidak berubah)'); }
    base.dataset = ds; base.unchanged = false; base.sig = sig;
    return sit_ok_(base);
  },
  getAdkDatasets: function (t, a) {
    return sit_ok_({ adk: sit_terpasang_() && sit_tokenSah_(a[0]) ? sit_baca_(t, 'adk') || {} : {} });
  },
  getMonthlyRealisasi: function (t) { return sit_ok_({ monthly: sit_bacaUmum_(t, 'monthly') }); },
  getShat3Fisik: function (t) { return sit_ok_({ fisik: sit_bacaUmum_(t, 'shat3') }); },
  getIlaspp: function (t) { return sit_ok_({ ilaspp: sit_bacaUmum_(t, 'ilaspp') }); },
  getUpTup: function (t) { return sit_ok_({ uptup: sit_bacaUmum_(t, 'uptup') }); },
  getPnbp: function (t) { return sit_ok_({ pnbp: sit_bacaUmum_(t, 'pnbp') }); },
  getAkrual: function (t) { return sit_ok_({ akrual: sit_bacaUmum_(t, 'akrual') }); },
  getKontrak: function (t) { return sit_ok_({ kontrak: sit_samarKontrak_(sit_bacaUmum_(t, 'kontrak')) }); },
  /* Nama penyedia lengkap, khusus Operator. */
  getKontrakLengkap: function (t, a) { sit_wajibOperator_(a[0]); return sit_ok_({ kontrak: sit_baca_(t, 'kontrak') }); },
  getPok: function (t) { return sit_ok_({ pok: sit_bacaUmum_(t, 'pok') }); },
  getRpdArsip: function (t) { return sit_ok_({ rpd: sit_bacaUmum_(t, 'rpd') }); },
  getBulan: function (t) { return sit_ok_({ bulan: sit_bacaUmum_(t, 'bulan') }); },
  compareUploadHistory: function (t, a) { return sit_banding_(t, String(a[0] || ''), String(a[1] || '')); },
  getPaparanBaseline: function (t, a) { return sit_baseline_(t, String(a[0] || '')); },
  getPaparanAset: function () { return sit_gagal_('Aset Paparan dilayani oleh situs (data/paparan-aset.txt).', 'VALIDATION'); },

  /* --- Operator --- */
  loginOperator: function (t, a) {
    if (!sit_terpasang_()) return sit_gagal_('Kode Operator belum dipasang di server. Jalankan pasangKodeOperator() di editor Apps Script.', 'AUTH_NOT_SETUP');
    var id = sit_cariKodeOp_(a[0]);
    if (!id) { var salah = sit_periksaKode_(a[0]); if (salah) return salah; }
    var tok = sit_buatToken_(id);
    return sit_ok_({ token: tok, security: sit_keamanan_(tok) }, 'Verifikasi berhasil.');
  },
  /* Ganti kode Pengelola. Kode Operator lain dibuat lewat authGantiKode. */
  changeOperatorCode: function (t, a) {
    sit_wajibPengelola_(a[2]);
    var baru = String(a[1] || '');
    if (!sit_kodeKuat_(baru)) return sit_gagal_('Kode Pengelola baru ' + SITUS_ATURAN_KODE + '.', 'VALIDATION');
    var salah = sit_periksaKode_(a[0]); if (salah) return salah;
    sit_kunci_(function () {
      var salt = Utilities.getUuid();
      sit_setProp_('SITUS_OP_SALT', salt); sit_setProp_('SITUS_OP_HASH', sit_hash_(baru, salt)); sit_setProp_('SITUS_OP_KUAT', '1');
      sit_setProp_('SITUS_GEN', String(Number(sit_prop_('SITUS_GEN', '1')) + 1));
    });
    var tok = sit_buatToken_();
    return sit_ok_({ token: tok, security: sit_keamanan_(tok) }, 'Kode Pengelola diperbarui. Semua sesi lain berakhir; kode Operator lain tidak berubah.');
  },
  logoutOperator: function (t, a) {
    /* Token yang sudah tidak berlaku tidak perlu dicabut lagi. */
    if (sit_terpasang_() && sit_tokenSah_(a[0])) sit_kunci_(function () { sit_cabutSesi_(a[0]); });
    return sit_ok_({ security: sit_keamanan_('') }, 'Sesi Operator diakhiri.');
  },
  logoutAllOperators: function (t, a) {
    var op = sit_wajibOperator_(a[0]);
    sit_kunci_(function () {
      if (op.utama) { sit_setProp_('SITUS_GEN', String(Number(sit_prop_('SITUS_GEN', '1')) + 1)); return; }
      var d = sit_daftarOp_(true); if (sit_punya_(d, op.id)) { d[op.id].v = sit_acak_(8); sit_simpanDaftarOp_(d); }
    });
    return sit_ok_({ security: sit_keamanan_('') }, op.utama ? 'Semua sesi Operator dicabut.' : 'Semua sesi Anda dicabut.');
  },

  /* --- kelola Operator (Pengelola). Membuat kode meminta kode Pengelola lagi, supaya sesi yang tercuri tidak dapat dipakai membuat akses tetap. --- */
  getDaftarOperator: function (t, a) { sit_wajibPengelola_(a[0]); return sit_ok_({ daftar: sit_daftarOpAman_() }); },
  authTambahOperator: function (t, a) {
    sit_wajibPengelola_(a[2]);
    var nama = sit_namaOp_(a[0]), salah = sit_periksaKode_(a[1]); if (salah) return salah;
    return sit_kunci_(function () {
      var d = sit_daftarOp_(true), ids = Object.keys(d), id;
      if (/^pengelola$/i.test(nama) || ids.some(function (k) { return d[k].n.toLowerCase() === nama.toLowerCase(); })) return sit_gagal_('Nama ini sudah dipakai. Beri nama yang berbeda.', 'VALIDATION');
      if (ids.length >= SITUS_MAKS_OPERATOR) return sit_gagal_('Paling banyak ' + SITUS_MAKS_OPERATOR + ' Operator. Cabut yang tidak dipakai lagi.', 'VALIDATION');
      do { id = sit_acak_(4); } while (sit_punya_(d, id));
      var o = { n: nama, b: sit_waktu_() }, kode = sit_pasangKodeOp_(o, id);
      d[id] = o; sit_simpanDaftarOp_(d);
      return sit_ok_({ nama: nama, kode: kode, daftar: sit_daftarOpAman_() }, 'Operator ' + nama + ' ditambahkan.');
    });
  },
  authGantiKode: function (t, a) {
    sit_wajibPengelola_(a[2]);
    var id = String(a[0] || ''), salah = sit_periksaKode_(a[1]); if (salah) return salah;
    return sit_kunci_(function () {
      var d = sit_daftarOp_(true);
      if (!sit_punya_(d, id)) return sit_gagal_('Operator tidak ditemukan.', 'NOT_FOUND');
      var kode = sit_pasangKodeOp_(d[id], id); sit_simpanDaftarOp_(d);
      return sit_ok_({ nama: d[id].n, kode: kode, daftar: sit_daftarOpAman_() }, 'Kode baru untuk ' + d[id].n + ' dibuat. Kode dan sesi lamanya tidak berlaku lagi.');
    });
  },
  authCabutOperator: function (t, a) {
    sit_wajibPengelola_(a[1]);
    var id = String(a[0] || '');
    return sit_kunci_(function () {
      var d = sit_daftarOp_(true);
      if (!sit_punya_(d, id)) return sit_gagal_('Operator tidak ditemukan.', 'NOT_FOUND');
      var nama = d[id].n; delete d[id]; sit_simpanDaftarOp_(d);
      return sit_ok_({ nama: nama, daftar: sit_daftarOpAman_() }, 'Akses ' + nama + ' dicabut.');
    });
  },
  /* Catatan perubahan terbaru, paling baru di atas. */
  getCatatan: function (t, a) {
    sit_wajibOperator_(a[0]);
    var L = sit_baca_(SITUS_CATATAN, SITUS_CATATAN);
    return sit_ok_({ catatan: (Array.isArray(L) ? L : []).slice(-100).reverse().map(function (c) { return { w: c.w, o: c.o, a: c.a, k: c.k, t: c.t }; }) });
  },

  /* --- tulis (Operator) --- */
  saveUploadedDataset: function (t, a) {
    var p = a[0] || {}; sit_wajibOperator_(a[1]);
    if (!Array.isArray(p.rows) || !p.rows.length || !Array.isArray(p.SAT) || !p.SAT.length) return sit_gagal_('Dataset kosong.', 'VALIDATION');
    var meta = p.meta || {};
    sit_cekTahunData_(meta.ts, t, 'Data SP2D');
    sit_cekKodeSp2d_(p);
    sit_cekUkuran_([p.SAT, p.rows, meta, p.aud], 10, 'Data SP2D');
    return sit_kunci_(function () {
      var ds = { SAT: p.SAT, rows: p.rows, meta: meta, aud: p.aud || null };
      sit_cekUnggahan_(ds, sit_datasetAktif_(t));
      var id = Utilities.getUuid(), hist = sit_riwayat_(t);
      var prev = hist.length ? hist[hist.length - 1] : (p.baseSummary ? { src: p.baseSummary.src, ts: p.baseSummary.ts, p: p.baseSummary.pagu, r: p.baseSummary.realisasi } : null);
      /* Total dihitung dari baris data, bukan dari ringkasan kiriman browser. */
      var pg = 0, rl = 0; ds.rows.forEach(function (r) { pg += r[5]; rl += r[6]; });
      var sr = pg ? rl / pg * 100 : 0;
      var pv = prev ? (Number(prev.p) ? Number(prev.r) / Number(prev.p) * 100 : 0) : null;
      hist.forEach(function (h) { if (h.status === 'Aktif') h.status = 'Sebelumnya'; });
      hist.push({ id: id, src: String(meta.src || ''), ts: String(meta.ts || ''), p: pg, r: rl, serapan: Math.round(sr * 100) / 100, user: 'operator',
        uploadedAt: sit_waktu_(), status: 'Aktif', dp: prev ? pg - Number(prev.p || 0) : null, dr: prev ? rl - Number(prev.r || 0) : null,
        dv: prev ? Math.round((sr - pv) * 100) / 100 : null, prevRef: prev ? String(prev.src || '') + (prev.ts ? ' (' + prev.ts + ')' : '') : '',
        hasSnap: true, hasRaw: false, rawUrl: '' });
      sit_tulis_(t, 'dataset', ds);
      sit_tulis_(t, 'snap_' + id, ds);
      sit_rapikanSnap_(t, hist);
      sit_tulis_(t, 'history', hist);
      var naik = ['dataset', 'history'], ym = sit_ymData_(meta.ts);
      try { if (ym && sit_simpanBulan_(t, ym, { ts: String(meta.ts || ''), src: String(meta.src || ''), w: sit_waktu_(), s: sit_ringkasBulan_(ds) }, false)) naik.push('bulan'); } catch (e) { /* snapshot bulanan gagal tidak membatalkan simpan SP2D */ }
      sit_naikVersi_(t, naik);
      return sit_ok_({ uploadId: id, history: hist, tahun: t }, 'Data SP2D tahun ' + t + ' tersimpan.');
    });
  },
  saveSp2dRawFile: function (t, a) {
    sit_wajibOperator_(a[4]);
    var id = String(a[0] || ''), nama = String(a[1] || 'sp2d.xlsx').replace(/[\\\/:*?"<>|]/g, '_').slice(0, 120);
    var bytes = Utilities.base64Decode(String(a[2] || ''));
    if (bytes.length > 25 * 1024 * 1024) return sit_gagal_('Berkas terlalu besar (maks 25 MB).', 'VALIDATION');
    return sit_kunci_(function () {
      var hist = sit_riwayat_(t), h = hist.filter(function (x) { return x.id === id; })[0];
      if (!h) return sit_gagal_('Riwayat unggahan tidak ditemukan.', 'NOT_FOUND');
      sit_sub_(sit_folder_(t, true), 'raw', true).createFile(Utilities.newBlob(bytes, String(a[3] || 'application/octet-stream'), id.slice(0, 8) + ' ' + nama));
      h.hasRaw = true;
      sit_tulis_(t, 'history', hist); sit_naikVersi_(t, 'history');
      return sit_ok_({ history: hist });
    });
  },
  restoreDefaultDataset: function (t, a) {
    sit_wajibOperator_(a[0]);
    return sit_kunci_(function () {
      var hist = sit_riwayat_(t);
      hist.forEach(function (h) { if (h.status === 'Aktif') h.status = 'Sebelumnya'; });
      sit_hapus_(t, 'dataset');
      sit_tulis_(t, 'history', hist);
      sit_naikVersi_(t, ['dataset', 'history']);
      return sit_ok_({ history: hist }, 'Data tahun ' + t + ' dikosongkan (kembali ke data bawaan).');
    });
  },
  activateHistoryDataset: function (t, a) {
    sit_wajibOperator_(a[1]);
    var id = String(a[0] || '');
    return sit_kunci_(function () {
      var ds = sit_bacaVersi_(t, id);
      if (!ds) return sit_gagal_('Arsip versi ini tidak tersimpan di server.', 'NOT_FOUND');
      var hist = sit_riwayat_(t);
      hist.forEach(function (h) { h.status = h.id === id ? 'Aktif' : (h.status === 'Aktif' ? 'Sebelumnya' : h.status); });
      sit_tulis_(t, 'dataset', ds);
      sit_tulis_(t, 'history', hist);
      sit_naikVersi_(t, ['dataset', 'history']);
      return sit_ok_({ dataset: ds, history: hist });
    });
  },
  /* Snapshot akhir bulan dari berkas SP2D bulan lalu (data aktif tidak berubah). d = {ym, ts, src, s}. */
  saveBulanSnapshot: function (t, a) {
    var d = a[0] || {}; sit_wajibOperator_(a[1]);
    var ym = String(d.ym || '');
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(ym) || !d.s || typeof d.s !== 'object' || !Object.keys(d.s).length) return sit_gagal_('Snapshot bulanan kosong atau tidak valid.', 'VALIDATION');
    if (Number(ym.slice(0, 4)) !== Number(t)) return sit_gagal_('Data SP2D bulan ' + ym + ' bukan milik tahun ' + t + '.', 'TAHUN_BEDA');
    if (sit_ymData_(d.ts) !== ym) return sit_gagal_('Tanggal data SP2D tidak cocok dengan bulan ' + ym + '.', 'VALIDATION');
    var bad = Object.keys(d.s).filter(function (k) { return !/^\d{6}$/.test(k) || !d.s[k] || typeof d.s[k] !== 'object'; });
    if (bad.length) return sit_gagal_('Kode satker tidak valid: ' + bad.slice(0, 3).join(', '), 'VALIDATION');
    if (JSON.stringify(d).length > 4 * 1024 * 1024) return sit_gagal_('Snapshot terlalu besar (maks 4 MB).', 'VALIDATION');
    return sit_kunci_(function () {
      var ds = sit_datasetAktif_(t), ymAktif = ds ? sit_ymData_((ds.meta || {}).ts) : '';
      if (ymAktif && ym >= ymAktif) return sit_gagal_('Bulan ' + ym + ' adalah bulan data aktif; snapshot bulan ini terisi otomatis saat SP2D diperbarui.', 'VALIDATION');
      var lama = (sit_baca_(t, 'bulan') || {})[ym];
      if (lama && sit_tsAngka_(lama.ts) > sit_tsAngka_(d.ts)) return sit_gagal_('Server sudah punya data ' + ym + ' yang lebih baru (' + lama.ts + ').', 'VALIDATION');
      var acuan = lama && lama.s ? Object.keys(lama.s) : Object.keys(sit_satkerBaris_(ds));
      var kurang = acuan.filter(function (k) { return !d.s[k]; }).sort();
      if (kurang.length) return sit_gagal_('Berkas bulan ' + ym + ' tidak memuat satker: ' + sit_daftarKurang_(kurang) + '. Data ' + ym + ' tidak diubah.', 'SATKER_KURANG');
      sit_simpanBulan_(t, ym, { ts: String(d.ts || ''), src: String(d.src || '').slice(0, 200), w: sit_waktu_(), s: d.s }, true);
      sit_naikVersi_(t, 'bulan');
      return sit_ok_({ bulan: sit_baca_(t, 'bulan') }, 'Data akhir bulan ' + ym + ' tersimpan.');
    });
  },
  saveShat3Fisik: function (t, a) {
    var d = a[0]; sit_wajibOperator_(a[1]);
    if (!d || !d.rows) return sit_gagal_('Data Fisik kosong.', 'VALIDATION');
    sit_cekTahunData_(d.meta && d.meta.ts, t, 'Data Fisik SHAT');
    sit_cekUkuran_(d, 1, 'Data Fisik SHAT');
    sit_cekBarisSatker_(d.rows, 'Data Fisik SHAT', function (o) { return !!o && typeof o === 'object' && !Array.isArray(o) && Object.keys(o).every(function (k) { return sit_angkaKosong_(o[k]); }); });
    return sit_kunci_(function () { sit_tulis_(t, 'shat3', d); sit_naikVersi_(t, 'shat3'); return sit_ok_({ fisik: d }); });
  },
  /* Target dan realisasi fisik ILASPP: rows = { kode satker: { t: target laporan (ha) atau null, r: realisasi (ha) } }. */
  saveIlaspp: function (t, a) {
    var d = a[0]; sit_wajibOperator_(a[1]);
    if (!d || !d.rows) return sit_gagal_('Data Fisik ILASPP kosong.', 'VALIDATION');
    var m = d.meta || {}, luas = function (v) { return sit_angka_(v) && v >= 0 && v <= 1e7; };
    sit_cekTahunData_(m.ts, t, 'Data Fisik ILASPP');
    sit_cekUkuran_(d, 1, 'Data Fisik ILASPP');
    sit_cekBarisSatker_(d.rows, 'Data Fisik ILASPP', function (o) { return !!o && typeof o === 'object' && (o.t === null || luas(o.t)) && luas(o.r); });
    var rows = {}, kode = Object.keys(d.rows);
    kode.forEach(function (k) { rows[k] = { t: d.rows[k].t, r: d.rows[k].r }; });
    d = { rows: rows, meta: { src: String(m.src || '').slice(0, 200), ts: String(m.ts).slice(0, 40), count: kode.length } };
    return sit_kunci_(function () { sit_tulis_(t, 'ilaspp', d); sit_naikVersi_(t, 'ilaspp'); return sit_ok_({ ilaspp: d }); });
  },
  /* Karwas UP atau TUP: d = { jenis: 'up' | 'tup', rows: [...], meta: { src, ts } }. Hanya bagian yang dikirim yang diganti.
     Baris UP: k kode satker, s sumber dana, up total, tg tanggal UP, gn GUP Nihil, st setoran, sg dan gp tanggal dan nilai SP2D GUP terakhir, br dan bt batas revolving dan teguran, kt keterangan.
     Baris TUP: k, s, tg tanggal TUP, n nilai, bt batas, gn GTUP Nihil, st setoran. Laporan TUP boleh kosong (tidak ada TUP).
     Riwayat TUP (jenis 'rw') punya aturan sendiri, lihat sit_simpanRiwayatTup_. */
  saveUpTup: function (t, a) {
    var d = a[0]; sit_wajibOperator_(a[1]);
    if (d && d.jenis === 'rw') return sit_simpanRiwayatTup_(t, d);
    if (!d || (d.jenis !== 'up' && d.jenis !== 'tup') || !Array.isArray(d.rows)) return sit_gagal_('Data UP atau TUP tidak valid.', 'VALIDATION');
    var up = d.jenis === 'up', nama = up ? 'Data UP' : 'Data TUP', m = d.meta || {}, ada = {};
    if ((up && !d.rows.length) || d.rows.length > 500) return sit_gagal_(nama + ' kosong atau terlalu banyak baris.', 'VALIDATION');
    sit_cekTahunData_(m.ts, t, nama);
    sit_cekUkuran_(d, 1, nama);
    var U = up ? ['up', 'gn', 'st', 'gp'] : ['n', 'gn', 'st'], G = up ? ['tg', 'sg', 'br', 'bt'] : ['tg', 'bt'];
    var rows = d.rows.map(function (r, i) {
      var sah = !!r && typeof r === 'object' && /^\d{6}$/.test(String(r.k)) && typeof r.s === 'string' && /^[A-Z][A-Z0-9 .\/-]{0,19}$/.test(r.s) &&
        U.every(function (k) { return sit_angka_(r[k]) && r[k] >= 0 && r[k] <= 1e12; }) &&
        G.every(function (k) { return r[k] === '' || (typeof r[k] === 'string' && /^20\d{2}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/.test(r[k])); }) &&
        (r.kt === undefined || (typeof r.kt === 'string' && /^[A-Z0-9 ]{1,30}$/.test(r.kt)));
      if (!sah) throw sit_galat_('VALIDATION', nama + ' baris ke-' + (i + 1) + ' tidak valid. Data tidak diubah.');
      if (r.tg && Number(r.tg.slice(0, 4)) !== Number(t)) throw sit_galat_('TAHUN_BEDA', nama + ' memuat tanggal ' + r.tg + ', bukan milik tahun ' + t + '. Data tidak diubah.');
      if (up && ada[r.k + r.s]) throw sit_galat_('VALIDATION', nama + ' satker ' + r.k + ' ' + r.s + ' tertulis lebih dari sekali. Data tidak diubah.');
      ada[r.k + r.s] = 1;
      var o = { k: String(r.k), s: r.s };
      G.concat(U).forEach(function (k) { o[k] = r[k]; });
      if (up && r.kt) o.kt = r.kt;
      return o;
    });
    return sit_kunci_(function () {
      var lama = sit_baca_(t, 'uptup') || {}, baru = { up: lama.up || null, tup: lama.tup || null };
      if (lama.rw) baru.rw = lama.rw;
      baru[d.jenis] = { rows: rows, meta: { src: String(m.src || '').slice(0, 200), ts: String(m.ts).slice(0, 40), count: rows.length } };
      sit_tulis_(t, 'uptup', baru); sit_naikVersi_(t, 'uptup');
      return sit_ok_({ uptup: baru });
    });
  },
  savePnbp: function (t, a) {
    var d = a[0]; sit_wajibOperator_(a[1]);
    if (!d || !d.rows) return sit_gagal_('Data PNBP kosong.', 'VALIDATION');
    sit_cekTahunData_(d.meta && d.meta.waktu, t, 'Data PNBP');
    sit_cekUkuran_(d, 1, 'Data PNBP');
    sit_cekBarisSatker_(d.rows, 'Data PNBP', function (v) { return Array.isArray(v) && v.length === 2 && v.every(sit_angka_); });
    return sit_kunci_(function () { sit_tulis_(t, 'pnbp', d); sit_naikVersi_(t, 'pnbp'); return sit_ok_({ pnbp: d }); });
  },
  saveMonthlyRealisasi: function (t, a) {
    var d = a[0]; sit_wajibOperator_(a[1]);
    if (!d || !d.rows) return sit_gagal_('Data Realisasi per Bulan kosong.', 'VALIDATION');
    var m = d.meta || {};
    sit_cekTahunData_(m.ts || m.waktu || m.uploadedAt, t, 'Realisasi per Bulan');
    sit_cekUkuran_(d, 1, 'Realisasi per Bulan');
    sit_cekBarisSatker_(d.rows, 'Realisasi per Bulan', function (v) { return Array.isArray(v) && v.length === 12 && v.every(sit_angkaKosong_); });
    return sit_kunci_(function () { sit_tulis_(t, 'monthly', d); sit_naikVersi_(t, 'monthly'); return sit_ok_({ monthly: d }); });
  },
  saveAkrual: function (t, a) {
    var d = a[0]; sit_wajibOperator_(a[1]);
    if (!d || !Array.isArray(d.coa) || !d.coa.length || !Array.isArray(d.satker) || !d.total) return sit_gagal_('Data akrual tidak lengkap.', 'VALIDATION');
    if (JSON.stringify(d).length > 8 * 1024 * 1024) return sit_gagal_('Data akrual terlalu besar (maks 8 MB).', 'VALIDATION');
    sit_cekTahunData_(d.waktu_unduh || d.tgl_data, t, 'Data akrual');
    delete d.diunggah;
    return sit_kunci_(function () { sit_cekAkrualUsang_(d, sit_baca_(t, 'akrual')); sit_tulis_(t, 'akrual', d); sit_naikVersi_(t, 'akrual'); return sit_ok_({ akrual: true, waktu_unduh: d.waktu_unduh || '' }); });
  },
  /* Monitoring Data Kontrak (MyIntress). Nama penyedia disimpan lengkap (kolom 'pny') dan disamarkan saat dibaca umum; nomor register penyedia TIDAK disimpan. */
  saveKontrak: function (t, a) {
    var d = a[0]; sit_wajibOperator_(a[1]);
    if (!d || !Array.isArray(d.rows) || !d.rows.length) return sit_gagal_('Data kontrak kosong.', 'VALIDATION');
    if (JSON.stringify(d).length > 4 * 1024 * 1024) return sit_gagal_('Data kontrak terlalu besar (maks 4 MB).', 'VALIDATION');
    sit_cekTahunData_(d.waktu_unduh, t, 'Data kontrak');
    var KOLOM = ['sat', 'kppn', 'no', 'nrk', 'nrkS', 'stNrk', 'tgl', 'mulai', 'selesai', 'uraian', 'nilai', 'bayar', 'sisa', 'status', 'akun', 'pny'];
    d.rows = d.rows.map(function (r) { var o = {}; KOLOM.forEach(function (k) { if (r[k] != null) o[k] = r[k]; }); return o; });
    if (d.rows.some(function (r) { return r.pny === SITUS_SAMAR; })) return sit_gagal_('Data ini sudah disamarkan, sehingga nama penyedia asli akan hilang. Unggah berkas Monitoring Data Kontrak dari MyIntress. Data di server tidak diubah.', 'VALIDATION');
    delete d.diunggah; delete d.samar; delete d.lengkap;
    return sit_kunci_(function () { sit_tulis_(t, 'kontrak', d); sit_naikVersi_(t, 'kontrak'); return sit_ok_({ kontrak: true, waktu_unduh: d.waktu_unduh || '' }); });
  },
  /* Data Detail Penganggaran (POK) per item, 25 satker: sumber angka rincian/RPD; ADK hanya pelengkap nama & keterangan.
     Situs mencocokkan pagu POK dengan pagu dashboard tahun terpilih sebelum mengirim; server memeriksa struktur & tahun. */
  savePok: function (t, a) {
    var d = a[0]; sit_wajibOperator_(a[1]);
    if (!d || !d.sat || typeof d.sat !== 'object') return sit_gagal_('Data POK kosong.', 'VALIDATION');
    var kode = Object.keys(d.sat);
    if (!kode.length) return sit_gagal_('Data POK tidak memuat satker.', 'VALIDATION');
    for (var i = 0; i < kode.length; i++) {
      var o = d.sat[kode[i]];
      if (!/^\d{6}$/.test(kode[i]) || !o || !Array.isArray(o.i) || !o.i.length) return sit_gagal_('Data POK satker ' + kode[i] + ' tidak lengkap.', 'VALIDATION');
      sit_cekKodePok_(kode[i], o);
    }
    if (d.rev) Object.keys(d.rev).forEach(function (k) {
      if (!/^\d{6}$/.test(k) || !d.rev[k] || !Array.isArray(d.rev[k].i)) throw sit_galat_('VALIDATION', 'Data POK revisi satker ' + k + ' tidak lengkap.');
      sit_cekKodePok_(k, d.rev[k]);
    });
    if (d.tahun && Number(d.tahun) !== Number(t)) return sit_gagal_('Data POK untuk tahun ' + d.tahun + ', sedangkan tahun yang dipilih ' + t + '.', 'TAHUN_BEDA');
    if (JSON.stringify(d).length > 8 * 1024 * 1024) return sit_gagal_('Data POK terlalu besar (maks 8 MB).', 'VALIDATION');
    delete d.diunggah;
    return sit_kunci_(function () {
      var aktif = sit_baca_(t, 'pok');
      sit_cekPokUsang_(d, aktif);
      var ds = sit_datasetAktif_(t);
      if (ds) sit_cekPaguPok_(d, aktif, ds); else sit_cekPokAwal_(d, aktif, t);
      /* Arsip ditulis lebih dulu: RPD lama tidak boleh hilang bila penyimpanan berikutnya gagal. */
      var A = sit_arsipRpd_(t, d, aktif);
      if (A) sit_tulis_(t, 'rpd', A);
      sit_tulis_(t, 'pok', d); sit_naikVersi_(t, A ? ['pok', 'rpd'] : 'pok');
      return sit_ok_({ pok: true, satker: kode.length, waktu: d.waktu || '', rpd: A || undefined });
    });
  },
  /* Kunci RPD triwulan: a = [triwulan 1..4, token, true bila mengunci ulang]. Hanya Pengelola, dan hanya selama triwulan itu berjalan,
     supaya acuan tidak dapat dibuat setelah realisasinya diketahui. */
  kunciRpd: function (t, a) {
    var tw = Number(a[0]); sit_wajibPengelola_(a[1]);
    if ([1, 2, 3, 4].indexOf(tw) < 0) return sit_gagal_('Triwulan tidak valid.', 'VALIDATION');
    return sit_kunci_(function () {
      var w = sit_waktu_(), ym = sit_ymData_(w).split('-'), nama = ['I', 'II', 'III', 'IV'][tw - 1];
      if (Number(ym[0]) !== Number(t) || Math.ceil(Number(ym[1]) / 3) !== tw) return sit_gagal_('RPD triwulan ' + nama + ' hanya dapat dikunci selama triwulan itu berjalan.', 'VALIDATION');
      var pok = sit_baca_(t, 'pok');
      if (!pok || !pok.sat || !Object.keys(pok.sat).length) return sit_gagal_('Belum ada POK tahun ' + t + ' di server.', 'VALIDATION');
      var A = sit_arsipRpd_(t, pok, null) || sit_baca_(t, 'rpd'), l = A.kunci && A.kunci[tw], sat = {};
      if (l && a[2] !== true) return sit_gagal_('RPD triwulan ' + nama + ' sudah dikunci pada ' + l.w + '.', 'SUDAH_DIKUNCI');
      Object.keys(pok.sat).forEach(function (k) { sat[k] = sit_ringkasRpd_(pok.sat[k]); });
      A.kunci = A.kunci || {}; A.kunci[tw] = { w: w, u: l ? (Number(l.u) || 0) + 1 : 0, sat: sat };
      sit_tulis_(t, 'rpd', A); sit_naikVersi_(t, 'rpd');
      return sit_ok_({ rpd: A, triwulan: nama, satker: Object.keys(sat).length, ulang: !!l });
    });
  },
  saveAdkBatch: function (t, a) {
    var list = a[0]; sit_wajibOperator_(a[1]);
    if (!Array.isArray(list) || !list.length) return sit_gagal_('Tidak ada ADK yang dikirim.', 'VALIDATION');
    list.forEach(function (o) {
      if (!o || !/^\d{6}$/.test(String(o.kode)) || !o.data) throw sit_galat_('VALIDATION', 'Data ADK tidak lengkap.');
      var th = Number(o.data.thang);
      if (th && th !== t) throw sit_galat_('TAHUN_BEDA', 'ADK satker ' + o.kode + ' adalah DIPA tahun ' + th + ', sedangkan tahun yang dipilih ' + t + '. Pilih tahun ' + th + ' lalu unggah ulang.');
    });
    return sit_kunci_(function () {
      var adk = sit_baca_(t, 'adk') || {};
      list.forEach(function (o) {
        var d = o.data; d._up = { file: String(o.file || (d._up && d._up.file) || ''), at: sit_waktu_() };
        adk[String(o.kode)] = d;
      });
      sit_tulis_(t, 'adk', adk); sit_naikVersi_(t, 'adk');
      return sit_ok_({ saved: list.length, total: Object.keys(adk).length });
    });
  }
};

function situsPost_(req) {
  _SIT_P = null; _SIT_OP = null;
  try {
    var nama = String(req.fn || ''), f = sit_punya_(SITUS_FN, nama) ? SITUS_FN[nama] : null;
    if (!f) return sit_gagal_('Fungsi tidak dikenal: ' + req.fn, 'VALIDATION');
    var tahun = sit_tahun_(req.tahun), args = Array.isArray(req.args) ? req.args : [], hasil = f(tahun, args);
    if (hasil.success && _SIT_OP && sit_punya_(SITUS_CATAT, nama)) sit_catat_(nama, tahun, args, hasil.data);
    return hasil;
  } catch (e) {
    return sit_gagal_(String((e && e.message) || e), (e && e.code) || 'ERROR');
  }
}

/* ---------- Banding riwayat & baseline Paparan ---------- */
function sit_banding_(tahun, idT, idP) {
  var dt = sit_ringkasVersi_(tahun, idT);
  if (!dt) return sit_gagal_('Arsip versi yang dibandingkan tidak tersimpan di server.', 'NOT_FOUND');
  var out = { targetSatkers: dt.sat };
  if (idP === '__DEFAULT__') { out.prevIsDefault = true; return sit_ok_(out); }
  var dp = sit_ringkasVersi_(tahun, idP);
  if (!dp) { out.prevMissing = true; return sit_ok_(out); }
  out.prevSatkers = dp.sat;
  return sit_ok_(out);
}
function sit_baseline_(tahun, id) {
  var v = sit_ringkasVersi_(tahun, id);
  if (!v) return sit_gagal_('Arsip versi ini tidak tersimpan di server.', 'NOT_FOUND');
  var sat = {};
  v.sat.forEach(function (s) { sat[s.code] = [s.p, s.r]; });
  return sit_ok_({ sat: sat, ts: v.ts });
}
function sit_rapikanSnap_(tahun, hist) {
  var ber = hist.filter(function (h) { return h.hasSnap; });
  ber.slice(0, Math.max(0, ber.length - SITUS_MAKS_SNAP)).forEach(function (h) {
    if (h.status === 'Aktif') return;
    sit_hapus_(tahun, 'snap_' + h.id); h.hasSnap = false;
  });
}

/* =====================================================================
 * Fungsi editor (dijalankan sendiri oleh pemilik)
 * ===================================================================== */

/** Pasang/ganti kode Pengelola (kode Operator lain tidak berubah): isi Script Property KODE_OPERATOR_BARU (min. 12 karakter, huruf dan angka), lalu jalankan fungsi ini. Nilai polos dihapus otomatis. */
function pasangKodeOperator() {
  var p = sit_props_(), kode = String(p.getProperty('KODE_OPERATOR_BARU') || '');
  if (!sit_kodeKuat_(kode)) throw new Error('Isi dulu Script Property KODE_OPERATOR_BARU (' + SITUS_ATURAN_KODE + '), lalu jalankan lagi.');
  var salt = Utilities.getUuid();
  p.setProperty('SITUS_OP_SALT', salt);
  p.setProperty('SITUS_OP_HASH', sit_hash_(kode, salt));
  p.setProperty('SITUS_OP_KUAT', '1');
  p.setProperty('SITUS_GEN', String(Number(p.getProperty('SITUS_GEN') || '1') + 1));
  p.deleteProperty('KODE_OPERATOR_BARU');
  _SIT_P = null;
  sit_secret_();
  Logger.log('✅ Kode Operator terpasang. KODE_OPERATOR_BARU sudah dihapus dari Script Properties.');
}

/** Salin data tahun 2026 yang sudah terbit di situs (folder data/2026/) ke server ini. Aman diulang: tidak menimpa bila server sudah berisi, kecuali timpa=true. */
function imporData2026() { imporTahunDariSitus_(2026, 'data/2026/', false); }

function imporTahunDariSitus_(tahun, jalur, timpa) {
  tahun = sit_tahun_(tahun);
  var ver = sit_versi_(tahun);
  if (!timpa && SITUS_NAMA.some(function (n) { return ver[n] !== '0'; })) {
    Logger.log('ℹ Server sudah berisi data tahun ' + tahun + '. Tidak ada yang diubah.'); return;
  }
  function ambil(f) {
    var r = UrlFetchApp.fetch(SITUS_URL_SITUS + jalur + f + '?v=' + Date.now(), { muteHttpExceptions: true });
    if (r.getResponseCode() !== 200) throw new Error('Gagal mengambil ' + jalur + f + ' (HTTP ' + r.getResponseCode() + ')');
    return JSON.parse(r.getContentText('UTF-8'));
  }
  sit_kunci_(function () {
    var man = ambil('manifest.json'), ds = ambil('dataset.json');
    var hist = (man.history || []).map(function (h) { var c = JSON.parse(JSON.stringify(h)); c.hasSnap = false; return c; });
    var naik = ['history'];
    if (ds.hasServerData && ds.dataset && (ds.dataset.rows || []).length) {
      sit_tulis_(tahun, 'dataset', ds.dataset); naik.push('dataset');
      var akt = hist.filter(function (h) { return h.status === 'Aktif'; })[0];
      if (akt && /^[A-Za-z0-9_-]{6,80}$/.test(akt.id)) { sit_tulis_(tahun, 'snap_' + akt.id, ds.dataset); akt.hasSnap = true; }
    }
    sit_tulis_(tahun, 'history', hist);
    var adk = ambil('adk.json').adk; if (adk && Object.keys(adk).length) { sit_tulis_(tahun, 'adk', adk); naik.push('adk'); }
    var f = ambil('shat3.json').fisik; if (f) { sit_tulis_(tahun, 'shat3', f); naik.push('shat3'); }
    var m = ambil('monthly.json').monthly; if (m) { sit_tulis_(tahun, 'monthly', m); naik.push('monthly'); }
    var pn = ambil('pnbp.json').pnbp; if (pn) { sit_tulis_(tahun, 'pnbp', pn); naik.push('pnbp'); }
    try { var ak = ambil('akrual-sulsel.json'); if (ak && Array.isArray(ak.coa) && ak.coa.length) { delete ak.diunggah; sit_tulis_(tahun, 'akrual', ak); naik.push('akrual'); } } catch (e) { /* tahun ini belum punya berkas akrual di situs */ }
    try { var bl = ambil('bulan.json'); if (bl && typeof bl === 'object' && Object.keys(bl).length) { sit_tulis_(tahun, 'bulan', bl); naik.push('bulan'); } } catch (e) { /* tahun ini belum punya berkas bulan.json */ }
    try { var il = ambil('ilaspp.json'); if (il && il.rows && Object.keys(il.rows).length) { sit_tulis_(tahun, 'ilaspp', il); naik.push('ilaspp'); } } catch (e) { /* tahun ini belum punya berkas ilaspp.json */ }
    try { var ut = ambil('uptup.json'); if (ut && (ut.up || ut.tup || ut.rw)) { sit_tulis_(tahun, 'uptup', ut); naik.push('uptup'); } } catch (e) { /* tahun ini belum punya berkas uptup.json */ }
    try { var pk = ambil('pok.json'); if (pk && pk.sat && Object.keys(pk.sat).length) { delete pk.diunggah; sit_tulis_(tahun, 'pok', pk); naik.push('pok'); } } catch (e) { /* tahun ini belum punya berkas pok.json */ }
    try { var rp = ambil('rpd.json'); if (rp && rp.sat) { sit_tulis_(tahun, 'rpd', rp); naik.push('rpd'); } } catch (e) { /* tahun ini belum punya berkas rpd.json */ }
    try { var ko = ambil('kontrak.json'); if (ko && Array.isArray(ko.rows) && ko.rows.length) { delete ko.diunggah; delete ko.samar; /* nama perorangan dari situs sudah tersamar: unggah ulang kontrak agar lengkap */ sit_tulis_(tahun, 'kontrak', ko); naik.push('kontrak'); } } catch (e) { /* tahun ini belum punya berkas kontrak di situs */ }
    sit_naikVersi_(tahun, naik);
    Logger.log('✅ Impor tahun ' + tahun + ': ' + naik.join(', ') + '. Riwayat ' + hist.length + ' entri. Nama pejabat ADK kosong (situs publik tidak memuatnya); unggah ulang ADK bila perlu.');
  });
}

/** Ringkasan isi server per tahun (tanpa rahasia). */
function cekSitus() {
  var ada = sit_tahunAda_();
  Logger.log('Tahun aktif bawaan: ' + sit_tahunAktif_() + ' · Kode Operator ' + (sit_terpasang_() ? 'terpasang' : 'BELUM dipasang') + ' · Operator tambahan ' + Object.keys(sit_daftarOp_()).length);
  if (!ada.length) Logger.log('Belum ada data tahun mana pun.');
  ada.forEach(function (t) {
    var ds = sit_datasetAktif_(t), adk = sit_baca_(t, 'adk') || {};
    Logger.log(t + ': dataset ' + (ds ? ds.rows.length + ' baris (' + ((ds.meta || {}).ts || '') + ')' : 'kosong') + ' · ADK ' + Object.keys(adk).length + ' satker · riwayat ' + sit_riwayat_(t).length + ' · akrual ' + (sit_baca_(t, 'akrual') ? 'ada' : 'kosong') + ' · kontrak ' + ((sit_baca_(t, 'kontrak') || {}).rows ? sit_baca_(t, 'kontrak').rows.length + ' baris' : 'kosong') + ' · POK ' + ((sit_baca_(t, 'pok') || {}).sat ? Object.keys(sit_baca_(t, 'pok').sat).length + ' satker' : 'kosong') + ' · bulan ' + Object.keys(sit_baca_(t, 'bulan') || {}).sort().join(',') + ' · versi ' + JSON.stringify(sit_versi_(t)));
  });
}
