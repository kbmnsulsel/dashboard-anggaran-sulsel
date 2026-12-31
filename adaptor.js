/* ============================================================================
 * adaptor.js — Penyambung frontend statis (GitHub Pages) ke REST API Apps Script
 * ----------------------------------------------------------------------------
 * Kode dashboard asli memanggil `google.script.run.namaFungsi(...)`. Berkas ini
 * meniru antarmuka itu memakai fetch(), sehingga kode asli tidak perlu diubah.
 *
 *  - Data BACA (dataset, realisasi bulanan, PNBP, SHAT3, aset Paparan)
 *    dilayani sebagai berkas JSON statis (data/*.json) + cache IndexedDB,
 *    sehingga buka & pindah menu tidak menunggu server.
 *  - Data BACA yang jarang dipakai (perbandingan riwayat, baseline Paparan)
 *    dan semua fungsi TULIS / Operator memanggil Apps Script (REST).
 *  - Rahasia TIDAK ada di sini. Hanya URL /exec (publik) di config.js.
 * ========================================================================== */
(function () {
  'use strict';
  var C = window.APP_CONFIG || {};
  var API = String(C.API_URL || '');
  var DATA0 = String(C.DATA_BASE || 'data/');
  /* ---------- Tahun anggaran: tahun aktif = folder data/, tahun lain = data/<tahun>/ (keduanya disinkron dari Apps Script).
     Server menyimpan data per tahun: unggahan Operator masuk ke tahun yang sedang dipilih. ---------- */
  var T_AKTIF = Number(C.TAHUN_AKTIF) || new Date().getFullYear(), T_MIN = Number(C.TAHUN_MIN) || 2020, T_MAX = Number(C.TAHUN_MAX) || T_AKTIF;
  /* Tanpa pilihan pengunjung: buka tahun terbaru yang sudah punya data (window.DSB_TAHUN_ISI dari data/tahun.js), bukan tahun aktif yang masih kosong. */
  var T_BUKA = (function () {
    var isi = Array.isArray(window.DSB_TAHUN_ISI) ? window.DSB_TAHUN_ISI.map(Number) : [], batas = new Date().getFullYear();
    isi = isi.filter(function (t) { return t >= T_MIN && t <= T_MAX && t <= batas; });
    return isi.length ? Math.max.apply(null, isi) : T_AKTIF;
  })();
  function pilihTahun() {
    var t = NaN;
    try { t = parseInt(new URLSearchParams(location.search).get('tahun'), 10); } catch (e) {}
    if (!(t >= T_MIN && t <= T_MAX)) { try { t = parseInt(localStorage.getItem('dsb_tahun'), 10); } catch (e) { t = NaN; } }
    return (t >= T_MIN && t <= T_MAX) ? t : T_BUKA;
  }
  var TAHUN = pilihTahun(), ARSIP = TAHUN !== T_AKTIF;
  var DATA = ARSIP ? DATA0 + TAHUN + '/' : DATA0;
  var DIR_BASE = DATA;   /* folder base.json/paparan-aset.txt; tahun tanpa folder memakai milik data/ */
  var YP = ARSIP ? 'y' + TAHUN + ':' : '';
  window.DSB_TAHUN = { tahun: TAHUN, aktif: T_AKTIF, min: T_MIN, max: T_MAX, arsip: ARSIP, data: DATA };
  /* Penyimpanan peramban dipisah per tahun (kecuali tema, sesi Operator, pilihan tahun) agar data tahun lain tidak tercampur. */
  if (ARSIP) {
    var SHARED = /^(dsb_theme|pantau_tema_v1|dsb_op_tok_v1|dsb_tahun|dsb_monev)$/, LSX = window.localStorage;
    ['getItem', 'setItem', 'removeItem'].forEach(function (fn) {
      var o = Storage.prototype[fn];
      Storage.prototype[fn] = function (k) {
        var a = Array.prototype.slice.call(arguments);
        if (this === LSX && typeof k === 'string' && !SHARED.test(k)) a[0] = 't' + TAHUN + '_' + k;
        return o.apply(this, a);
      };
    });
  }
  var API_OK = /^https?:\/\//.test(API) && !/GANTI|XXXX/i.test(API);
  var LS_VCHK = 'dsb_vchk_v1';
  var LS_MAIN = 'dsb_sulsel_v3';          // sama dengan konstanta LS di JavaScript.html
  var VCHK_MS = (C.VER_CHECK_SEC != null ? C.VER_CHECK_SEC : 120) * 1000;
  var NAMES = ['dataset', 'shat3', 'monthly', 'pnbp', 'history', 'akrual', 'kontrak', 'pok', 'bulan', 'ilaspp', 'uptup', 'rpd'];
  var FILE = { dataset: 'dataset.json', shat3: 'shat3.json', monthly: 'monthly.json', pnbp: 'pnbp.json' };
  var SEC_PUBLIK = { authEnabled: true, authConfigured: true, authorized: false, authMethod: '', hasAllowedEmails: false, activeEmailMasked: '' };

  /* ---------- IndexedDB (cache perangkat) ---------- */
  var IDB = {
    _p: null,
    open: function () {
      if (this._p) return this._p;
      this._p = new Promise(function (res) {
        try {
          var rq = indexedDB.open('dsb-cache', 1);
          rq.onupgradeneeded = function () { rq.result.createObjectStore('kv'); };
          rq.onsuccess = function () { res(rq.result); };
          rq.onerror = function () { res(null); };
          rq.onblocked = function () { res(null); };
        } catch (e) { res(null); }
      });
      return this._p;
    },
    get: function (k) {
      return this.open().then(function (db) {
        if (!db) return undefined;
        return new Promise(function (res) {
          try {
            var rq = db.transaction('kv', 'readonly').objectStore('kv').get(YP + k);
            rq.onsuccess = function () { res(rq.result); };
            rq.onerror = function () { res(undefined); };
          } catch (e) { res(undefined); }
        });
      });
    },
    set: function (k, v) {
      return this.open().then(function (db) {
        if (!db) return;
        return new Promise(function (res) {
          try {
            var tx = db.transaction('kv', 'readwrite');
            tx.objectStore('kv').put(v, YP + k);
            tx.oncomplete = function () { res(); };
            tx.onerror = function () { res(); };
            tx.onabort = function () { res(); };
          } catch (e) { res(); }
        });
      });
    },
    delPrefix: function (prefix, keep) {
      return this.open().then(function (db) {
        if (!db) return;
        return new Promise(function (res) {
          try {
            var tx = db.transaction('kv', 'readwrite'), st = tx.objectStore('kv'), rq = st.openKeyCursor();
            rq.onsuccess = function () {
              var c = rq.result;
              if (!c) return;
              if (String(c.key).indexOf(YP + prefix) === 0 && c.key !== YP + keep) st.delete(c.key);
              c.continue();
            };
            tx.oncomplete = function () { res(); };
            tx.onerror = function () { res(); };
          } catch (e) { res(); }
        });
      });
    }
  };

  /* ---------- Util jaringan ---------- */
  function jfetch(url, opt) {
    return fetch(url, opt).then(function (r) {
      if (!r.ok) throw new Error('HTTP ' + r.status + ' untuk ' + url.split('?')[0]);
      return r;
    });
  }
  function qs(o) {
    return Object.keys(o).map(function (k) { return encodeURIComponent(k) + '=' + encodeURIComponent(o[k] == null ? '' : o[k]); }).join('&');
  }
  function apiGet(params) {
    if (!API_OK) return Promise.reject(new Error('Alamat API belum diisi di config.js.'));
    return jfetch(API + (API.indexOf('?') < 0 ? '?' : '&') + qs(params), { method: 'GET', redirect: 'follow' })
      .then(function (r) { return r.json(); });
  }
  function apiGetT(params) { params.tahun = TAHUN; return apiGet(params); }
  function apiPost(fn, args) {
    if (!API_OK) return Promise.reject(new Error('Alamat API belum diisi di config.js.'));
    return jfetch(API, {
      method: 'POST', redirect: 'follow',
      /* text/plain agar tidak memicu preflight CORS (Apps Script tidak menjawab OPTIONS) */
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify({ fn: fn, args: args, tahun: TAHUN })
    }).then(function (r) { return r.json(); });
  }

  /* ---------- Data statis (versi + IndexedDB) ---------- */
  var _man = null;
  function loadManifest() {
    if (_man) return _man;
    _man = jfetch(DATA + 'manifest.json', { cache: 'no-cache' })
      .then(function (r) { return r.json(); })
      .then(function (m) { IDB.set('manifest', m); return m; })
      .catch(function (e) {
        if (ARSIP && /HTTP 404/.test(String(e && e.message))) {
          /* Tahun ini belum punya folder data di situs: mulai kosong, berkas bawaan dari data/. Data server (bila sudah diunggah) dimuat lewat checkLive. */
          DIR_BASE = DATA0;
          return jfetch(DATA0 + 'manifest.json', { cache: 'no-cache' }).then(function (r) { return r.json(); }).then(function (m0) {
            return { ver: {}, sec: m0.sec || {}, h: m0.h || {}, hasServerData: false, sig: '', history: [], _kosong: true };
          });
        }
        return IDB.get('manifest').then(function (m) { if (m) return m; throw e; });
      });
    return _man;
  }
  var _stat = {};
  function getStatic(file, ver) {
    var key = 's:' + file + ':' + ver;
    if (_stat[key]) return _stat[key];
    _stat[key] = IDB.get(key).then(function (v) {
      if (v !== undefined) return v;
      var dir = /^(base\.json|paparan-aset\.txt)$/.test(file) ? DIR_BASE : DATA;
      return jfetch(dir + file + '?v=' + encodeURIComponent(ver)).then(function (r) {
        return /\.json$/.test(file) ? r.json() : r.text();
      }).then(function (v2) {
        IDB.set(key, v2).then(function () { IDB.delPrefix('s:' + file + ':', key); });
        return v2;
      });
    }).catch(function (e) { delete _stat[key]; throw e; });
    return _stat[key];
  }

  /* ---------- Data "live" dari Apps Script (bila lebih baru dari berkas statis) ---------- */
  var live = {};          // name -> bentuk respons live
  var liveV = {};         // name -> versi server dari live[name]
  /* Data server yang sudah pernah diambil disimpan di perangkat ("live:<nama>" = {v, mv, x}) dan dipakai lagi saat halaman dimuat ulang,
     supaya tampilan tidak mundur ke berkas situs yang lebih lama. mv = versi berkas situs saat disimpan: bila situs sudah disinkron ulang, simpanan dibuang. */
  function simpanLive(n, v, mv, x) { live[n] = x; liveV[n] = String(v); IDB.set('live:' + n, { v: String(v), mv: String(mv), x: x }); }
  function buangLive(n) { delete live[n]; delete liveV[n]; IDB.set('live:' + n, null); }
  function pulihLive(man) {
    var mv = man.ver || {};
    return Promise.all(NAMES.map(function (n) {
      return IDB.get('live:' + n).then(function (o) {
        if (!o || !o.x) return;
        if (o.mv === String(mv[n]) && o.v !== String(mv[n])) { live[n] = o.x; liveV[n] = o.v; } else IDB.set('live:' + n, null);
      }, function () {});
    }));
  }
  var subs = {};          // name -> [{ok, build}]
  function subscribe(name, ok, build) { (subs[name] = subs[name] || []).push({ ok: ok, build: build }); }
  function notify(name) {
    (subs[name] || []).forEach(function (s) {
      Promise.resolve().then(s.build).then(function (r) { if (s.ok) s.ok(r); }, function () {});
    });
    if (name === 'dataset' || name === 'history') {
      (subs.dataset || []).length; /* getInitialServerData terdaftar di 'dataset' */
    }
  }
  var STALE = false;   /* tahun aktif baru, data server masih milik tahun sebelumnya: tampil kosong sampai Operator mengunggah */
  function dataOf(name) {
    if (live[name]) return Promise.resolve(live[name]);
    if (STALE) return Promise.resolve({});
    return loadManifest().then(function (m) { return getStatic(FILE[name], (m.ver || {})[name] || '0'); });
  }
  var _vchkDone = false;
  var tahu = {};          // name -> versi server yang sudah tampil di tab ini
  function checkLive() {
    if (_vchkDone || !API_OK) return;
    _vchkDone = true;
    var last = 0;
    try { last = Number(localStorage.getItem(LS_VCHK) || 0); } catch (e) {}
    if (!STALE && Date.now() - last < VCHK_MS) return;
    loadManifest().then(function (m) {
      return apiGetT({ action: 'ver' }).then(function (r) {
        try { localStorage.setItem(LS_VCHK, String(Date.now())); } catch (e) {}
        if (!r || !r.success || !r.data || !r.data.ver) return;
        var lv = r.data.ver, mv = m.ver || {}, jobs = [];
        NAMES.forEach(function (n) {
          if (lv[n] == null) return;
          if (String(lv[n]) === String(mv[n])) { tahu[n] = String(lv[n]); if (liveV[n]) { buangLive(n); notify(n === 'history' ? 'dataset' : n); } return; }
          if (String(lv[n]) === liveV[n]) tahu[n] = liveV[n];
          else {
            jobs.push(apiGetT({ action: 'live', name: n, v: lv[n] }).then(function (x) {
              if (x && x.success && x.data) {
                simpanLive(n, lv[n], mv[n], x.data); tahu[n] = String(lv[n]);
                if (n === 'dataset' && x.data.hasServerData && STALE) {
                  /* Data tahun ini sudah diunggah ke server (belum tersinkron ke situs): lepas penanda kosong. */
                  window.DSB_TAHUN.kosong = false;
                  var kb = document.getElementById('kosong-badge'); if (kb) kb.parentNode.removeChild(kb);
                }
                notify(n === 'history' ? 'dataset' : n);
              }
            }, function () {}));
          }
        });
        return Promise.all(jobs);
      });
    }).catch(function () { _vchkDone = false; });
  }

  /* ---------- Tab yang dibiarkan terbuka: periksa data baru tiap 5 menit dan setiap kali tab dibuka kembali ---------- */
  var SEGAR_MS = 300000, KEMBALI_MS = 30000, NAMA_DATA = { dataset: 'SP2D', pok: 'POK', akrual: 'realisasi akrual', kontrak: 'kontrak', pnbp: 'PNBP', shat3: 'fisik SHAT', ilaspp: 'fisik ILASPP', uptup: 'UP dan TUP', rpd: 'arsip RPD', monthly: 'realisasi per bulan', bulan: 'data akhir bulan' };
  var _cekT = 0, _cekJalan = false, _simpan = 0;
  function muatUlangSegar() { try { localStorage.removeItem(LS_VCHK); } catch (e) {} location.reload(); }
  /* Muat ulang sendiri hanya bila tidak ada yang terganggu: bukan Operator, tanpa filter, tidak sedang layar penuh atau membuka jendela. */
  function bolehOtomatis() {
    try {
      if (sessionStorage.getItem('dsb_op_tok_v1') || document.fullscreenElement || document.querySelector('[id$="md"]:not([hidden]).modal-backdrop')) return false;
      var a = document.activeElement; if (a && /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName)) return false;
      return window.activeFilterLabels().length === 0;
    } catch (e) { return false; }
  }
  function pitaBaru(apa) {
    var b = document.getElementById('data-baru');
    if (!b) {
      b = document.createElement('div'); b.id = 'data-baru'; b.setAttribute('role', 'status');
      b.style.cssText = 'position:fixed;left:12px;right:12px;margin:0 auto;width:fit-content;max-width:640px;z-index:9000;display:flex;align-items:center;gap:12px;box-sizing:border-box;padding:10px 12px 10px 16px;border-radius:10px;background:#10243f;color:#fff;border:1px solid rgba(255,255,255,.22);box-shadow:0 8px 24px rgba(0,0,0,.28);font-size:14px;line-height:1.35';
      var s = document.createElement('span'), k = document.createElement('button'), c = document.createElement('style');
      k.type = 'button'; k.textContent = 'Muat ulang'; k.onclick = muatUlangSegar;
      k.style.cssText = 'flex:none;min-height:36px;padding:0 14px;border:0;border-radius:8px;background:#fff;color:#10243f;font:inherit;font-weight:600;cursor:pointer';
      c.textContent = '#data-baru{bottom:18px}@media(max-width:900px){#data-baru{bottom:84px}}@media print{#data-baru{display:none!important}}';
      b.appendChild(s); b.appendChild(k); b.appendChild(c); document.body.appendChild(b);
    }
    b.firstChild.textContent = 'Data ' + (apa.length <= 2 ? apa.join(' dan ') : 'baru') + (apa.length <= 2 ? ' sudah diperbarui.' : ' sudah tersedia.') + ' Angka di layar ini masih yang lama.';
  }
  function cekSegar(kembali) {
    if (!API_OK || !window.__DSB_RUN || _cekJalan || _simpan || document.hidden) return;
    if (Date.now() - _cekT < (kembali ? KEMBALI_MS : SEGAR_MS)) return;
    _cekT = Date.now(); _cekJalan = true;
    apiGetT({ action: 'ver', t: _cekT }).then(function (r) {
      _cekJalan = false;
      if (_simpan || !r || !r.success || !r.data || !r.data.ver) return;
      var lv = r.data.ver, baru = [], belum = false;
      NAMES.forEach(function (n) {
        if (lv[n] == null || n === 'history') return;
        if (tahu[n] === undefined) belum = true; else if (tahu[n] !== String(lv[n])) baru.push(NAMA_DATA[n] || n);
      });
      if (baru.length) { if (kembali && bolehOtomatis()) muatUlangSegar(); else pitaBaru(baru); return; }
      /* Pemeriksaan saat halaman dibuka dilewati atau gagal: ulangi sekarang. */
      if (belum) { try { localStorage.removeItem(LS_VCHK); } catch (e) {} _vchkDone = false; checkLive(); }
    }, function () { _cekJalan = false; });
  }
  function pantauSegar() {
    _cekT = Date.now();
    setInterval(function () { cekSegar(false); }, 30000);
    document.addEventListener('visibilitychange', function () { if (!document.hidden) cekSegar(true); });
    window.addEventListener('pageshow', function (e) { if (e.persisted) cekSegar(true); });
  }

  /* ---------- Implementasi fungsi server ---------- */
  var okEnv = function (data, msg) { return { success: true, data: data, message: msg || 'OK' }; };

  function histPublik() {
    if (live.history && Array.isArray(live.history.history)) return Promise.resolve(live.history.history);
    return loadManifest().then(function (m) { return m.history || []; });
  }
  function sdMeta() {
    return loadManifest().then(function (m) {
      var d = live.dataset;
      return {
        has: d ? !!d.hasServerData : !!m.hasServerData,
        sig: d ? (d.sig || '') : (m.sig || ''),
        sec: m.sec || {}
      };
    });
  }
  function buildInitial(clientSig) {
    return Promise.all([sdMeta(), histPublik()]).then(function (a) {
      var meta = a[0], hist = a[1];
      var sec = Object.assign({}, SEC_PUBLIK, meta.sec, { authorized: false, authMethod: '', activeEmailMasked: '' });
      var base = { configured: true, hasServerData: meta.has, history: hist, info: null, security: sec };
      if (!meta.has) return okEnv(Object.assign(base, { dataset: null }), 'OK');
      if (clientSig && String(clientSig) === String(meta.sig)) {
        return okEnv(Object.assign(base, { dataset: null, unchanged: true }), 'OK (data tidak berubah)');
      }
      return dataOf('dataset').then(function (d) {
        return okEnv(Object.assign(base, { dataset: d.dataset || null, unchanged: false, sig: d.sig || meta.sig }), 'OK');
      });
    });
  }

  var _pokKini = null;   /* balasan POK terakhir dari server: {v, x} */
  var IMPL = {
    getInitialServerData: function (args, ok) {
      var token = args[0], csig = args[1];
      var publik = function () { subscribe('dataset', ok, function () { return buildInitial(''); }); return buildInitial(csig); };
      if (token && !ARSIP) return apiPost('getInitialServerData', [token, csig]);   // Operator: diverifikasi server (tahun terpilih)
      if (token) return serverPerTahun().then(function (ya) { return ya ? apiPost('getInitialServerData', [token, csig]) : publik(); });
      return publik();
    },
    getMonthlyRealisasi: function (args, ok) {
      var build = function () { return dataOf('monthly').then(function (d) { return okEnv({ monthly: d.monthly || null }); }); };
      subscribe('monthly', ok, build);
      return build();
    },
    getShat3Fisik: function (args, ok) {
      var build = function () { return dataOf('shat3').then(function (d) { return okEnv({ fisik: d.fisik || null }); }); };
      subscribe('shat3', ok, build);
      return build();
    },
    /* Realisasi Akrual: data server (live, bila lebih baru dari berkas situs) → berkas situs data[/tahun]/akrual-sulsel.json → null. */
    getAkrual: function (args, ok) {
      var build = function () {
        var l = live.akrual && live.akrual.akrual;
        if (l) return Promise.resolve(okEnv({ akrual: l, live: true }));
        return jfetch(DATA + 'akrual-sulsel.json', { cache: 'no-cache' }).then(function (r) { return r.json(); })
          .then(function (d) { return okEnv({ akrual: d, live: false }); },
            function (e) { if (/HTTP 404/.test(String(e && e.message))) return okEnv({ akrual: null, live: false }); throw e; });
      };
      subscribe('akrual', ok, build);
      return build();
    },
    /* Akrual langsung dari server saat ini, tanpa berkas situs atau cache. Dasar penggabungan unggahan per satker. */
    getAkrualTerbaru: function () {
      return apiGetT({ action: 'live', name: 'akrual', v: 'kini-' + Date.now() }).then(function (x) {
        if (x && x.success && x.data && x.data.akrual) live.akrual = x.data;
        return x;
      });
    },
    /* POK (Data Detail Penganggaran): data server (live) → berkas situs data[/tahun]/pok.json → null. */
    getPok: function (args, ok) {
      var build = function () {
        var l = live.pok && live.pok.pok;
        if (l) return Promise.resolve(okEnv({ pok: l, live: true }));
        return jfetch(DATA + 'pok.json', { cache: 'no-cache' }).then(function (r) { return r.json(); })
          .then(function (d) { return okEnv({ pok: d, live: false }); },
            function (e) { if (/HTTP 404/.test(String(e && e.message))) return okEnv({ pok: null, live: false }); throw e; });
      };
      subscribe('pok', ok, build);
      return build();
    },
    /* POK langsung dari server saat ini (dasar penggabungan unggahan per satker). Diunduh ulang hanya bila versinya berubah sejak pembacaan terakhir. */
    getPokTerbaru: function () {
      return apiGetT({ action: 'ver', t: Date.now() }).then(function (r) {
        var v = r && r.success && r.data && r.data.ver ? r.data.ver.pok : null;
        if (v == null) throw new Error('versi data server tidak terbaca');
        if (_pokKini && _pokKini.v === String(v)) return _pokKini.x;
        return apiGetT({ action: 'live', name: 'pok', v: 'kini-' + Date.now() }).then(function (x) {
          if (x && x.success && x.data) { _pokKini = { v: String(v), x: x }; if (x.data.pok) live.pok = x.data; }
          return x;
        });
      });
    },
    /* POK tahun lain dari server: pembanding saat mengunggah POK ke tahun yang belum punya data SP2D. */
    getPokTahun: function (args) { return apiGet({ action: 'live', name: 'pok', tahun: Number(args[0]), v: 'kini-' + Date.now() }); },
    /* Snapshot realisasi akhir bulan (kolom Periode Lalu/Ini menu Rincian): server (live) → data[/tahun]/bulan.json → null. */
    getBulan: function (args, ok) {
      var build = function () {
        var l = live.bulan && live.bulan.bulan;
        if (l) return Promise.resolve(okEnv({ bulan: l, live: true }));
        return jfetch(DATA + 'bulan.json', { cache: 'no-cache' }).then(function (r) { return r.json(); })
          .then(function (d) { return okEnv({ bulan: d, live: false }); },
            function (e) { if (/HTTP 404/.test(String(e && e.message))) return okEnv({ bulan: null, live: false }); throw e; });
      };
      subscribe('bulan', ok, build);
      return build();
    },
    /* Monitoring Kontrak: data server (live) → berkas situs data[/tahun]/kontrak.json → null. */
    getKontrak: function (args, ok) {
      var build = function () {
        var l = live.kontrak && live.kontrak.kontrak;
        if (l) return Promise.resolve(okEnv({ kontrak: l, live: true }));
        return jfetch(DATA + 'kontrak.json', { cache: 'no-cache' }).then(function (r) { return r.json(); })
          .then(function (d) { return okEnv({ kontrak: d, live: false }); },
            function (e) { if (/HTTP 404/.test(String(e && e.message))) return okEnv({ kontrak: null, live: false }); throw e; });
      };
      subscribe('kontrak', ok, build);
      return build();
    },
    /* Fisik ILASPP: data server (live) → berkas situs data[/tahun]/ilaspp.json, hanya bila manifest mencatat pernah diunggah → null. */
    getIlaspp: function (args, ok) {
      var build = function () {
        if (live.ilaspp || STALE) return Promise.resolve(okEnv({ ilaspp: (live.ilaspp || {}).ilaspp || null }));
        return loadManifest().then(function (m) {
          var v = String((m.ver || {}).ilaspp || '0');
          return v === '0' ? null : getStatic('ilaspp.json', v);
        }).then(function (d) { return okEnv({ ilaspp: d || null }); });
      };
      subscribe('ilaspp', ok, build);
      return build();
    },
    /* UP dan TUP: aturan yang sama dengan ILASPP, berkas situs data[/tahun]/uptup.json. */
    getUpTup: function (args, ok) {
      var build = function () {
        if (live.uptup || STALE) return Promise.resolve(okEnv({ uptup: (live.uptup || {}).uptup || null }));
        return loadManifest().then(function (m) {
          var v = String((m.ver || {}).uptup || '0');
          return v === '0' ? null : getStatic('uptup.json', v);
        }).then(function (d) { return okEnv({ uptup: d || null }); });
      };
      subscribe('uptup', ok, build);
      return build();
    },
    /* Arsip dan kunci RPD: aturan yang sama dengan ILASPP, berkas situs data[/tahun]/rpd.json. */
    getRpdArsip: function (args, ok) {
      var build = function () {
        if (live.rpd || STALE) return Promise.resolve(okEnv({ rpd: (live.rpd || {}).rpd || null }));
        return loadManifest().then(function (m) {
          var v = String((m.ver || {}).rpd || '0');
          return v === '0' ? null : getStatic('rpd.json', v);
        }).then(function (d) { return okEnv({ rpd: d || null }); });
      };
      subscribe('rpd', ok, build);
      return build();
    },
    getPnbp: function (args, ok) {
      var build = function () { return dataOf('pnbp').then(function (d) { return okEnv({ pnbp: d.pnbp || null }); }); };
      subscribe('pnbp', ok, build);
      return build();
    },
    getPaparanAset: function () {
      return loadManifest().then(function (m) {
        return getStatic('paparan-aset.txt', (m.h || {}).paparan || '0');
      }).then(function (t) { return okEnv({ aset: t }); });
    },
    compareUploadHistory: function (args) {
      return apiGetT({ action: 'compare', t: args[0], p: args[1] || '' });
    },
    getPaparanBaseline: function (args) {
      return apiGetT({ action: 'baseline', id: args[0], sat: args[1] });
    }
  };

  /* Server lama hanya menyimpan satu tahun: tahun non-aktif hanya boleh menulis bila server menjawab action=tahun (Situs.gs). */
  var _perTahun = null;
  function serverPerTahun() {
    if (!_perTahun) _perTahun = apiGet({ action: 'tahun' }).then(function (r) { return !!(r && r.success && r.data && Array.isArray(r.data.ada)); }, function () { _perTahun = null; return false; });
    return _perTahun;
  }
  var BACA_SAJA = /^(get|verify|login|logout|ping|check|auth|compare)/i;
  function sesudahSimpan(beres) {
    apiGetT({ action: 'ver', t: Date.now() }).then(function (r) {
      var lv = r && r.success && r.data && r.data.ver;
      if (lv) NAMES.forEach(function (n) { if (lv[n] != null) tahu[n] = String(lv[n]); });
      beres();
    }, beres);
  }
  function dispatch(name, args, ok, fail) {
    var tulis = !BACA_SAJA.test(name) && !IMPL[name], beres = function () { if (tulis) { tulis = false; _simpan--; } };
    if (tulis) _simpan++;
    Promise.resolve().then(function () {
      if (IMPL[name]) return IMPL[name](args, ok);
      if (ARSIP && !BACA_SAJA.test(name)) return serverPerTahun().then(function (ya) {
        if (!ya) throw new Error('Server belum menyimpan data per tahun. Unggahan hanya untuk tahun ' + T_AKTIF + ' sampai server per tahun dipasang.');
        return apiPost(name, args);
      });
      return apiPost(name, args);
    }).then(function (r) {
      if (tulis && r && r.success) sesudahSimpan(beres); else beres();
      /* Setelah menyimpan ke server, muat ulang berikutnya harus memeriksa server lagi. */
      if (!BACA_SAJA.test(name) && r && r.success) { try { localStorage.removeItem(LS_VCHK); } catch (e) {} }
      if (ok) ok(r);
    }, function (e) {
      beres();
      var err = e instanceof Error ? e : new Error(String(e && e.message || e || 'Kesalahan tidak diketahui'));
      if (/Failed to fetch|NetworkError|Load failed/i.test(err.message)) err = new Error('Tidak dapat terhubung ke server. Periksa koneksi internet.');
      if (fail) fail(err); else if (window.console) console.warn('[adaptor] ' + name + ':', err.message);
    });
  }

  function runner(ok, fail) {
    return new Proxy({}, {
      get: function (_, name) {
        if (name === 'withSuccessHandler') return function (f) { return runner(f, fail); };
        if (name === 'withFailureHandler') return function (f) { return runner(ok, f); };
        if (name === 'withUserObject') return function () { return runner(ok, fail); };
        if (typeof name !== 'string' || name === 'then') return undefined;
        return function () { dispatch(name, Array.prototype.slice.call(arguments), ok, fail); };
      }
    });
  }
  window.google = { script: { run: runner(null, null) } };

  /* ---------- Boot: data statis → konstanta global → jalankan kode aplikasi ---------- */
  function domReady() {
    return new Promise(function (res) {
      if (document.readyState !== 'loading') res();
      else document.addEventListener('DOMContentLoaded', function () { res(); });
    });
  }
  function injectConsts(obj) {
    var code = '';
    Object.keys(obj).forEach(function (kind) {
      Object.keys(obj[kind]).forEach(function (k) { code += kind + ' ' + k + '=' + JSON.stringify(obj[kind][k]) + ';\n'; });
    });
    var s = document.createElement('script');
    s.textContent = code;
    document.head.appendChild(s);
  }
  function seedLocal(man) {
    /* Pengunjung baru: mulai dari data server aktif (seperti pengunjung yang sudah pernah membuka). */
    var has = false;
    try { has = !!localStorage.getItem(LS_MAIN); } catch (e) { return Promise.resolve(); }
    if (has || !man.hasServerData) return Promise.resolve();
    return getStatic(FILE.dataset, (man.ver || {}).dataset || '0').then(function (d) {
      if (!d || !d.dataset) return;
      var ds = d.dataset;
      try {
        localStorage.setItem(LS_MAIN, JSON.stringify({ SAT: ds.SAT, rows: ds.rows, meta: ds.meta, hist: man.history || [], aud: ds.aud || null, isDefault: false }));
      } catch (e) { /* kuota penuh: aplikasi tetap jalan dari data bawaan lalu sinkron */ }
    }).catch(function () {});
  }
  function showFatal(e) {
    var m = document.getElementById('msg');
    var t = 'Gagal memuat data dashboard: ' + ((e && e.message) || e) + '. Muat ulang halaman (Ctrl+Shift+R).';
    if (m) { m.className = 'card err'; m.style.display = 'flex'; m.textContent = t; } else { document.body.textContent = t; }
  }
  /* ---------- Pemilih tahun ---------- */
  function setTahun(t) {
    try { localStorage.setItem('dsb_tahun', String(t)); } catch (e) {}
    var u = new URL(location.href);
    if (t === T_BUKA) u.searchParams.delete('tahun'); else u.searchParams.set('tahun', String(t));
    var nu = u.toString();
    if (nu === location.href) location.reload(); else location.href = nu;
  }
  function isiPemilih(sel) {
    if (!sel) return;
    var h = '';
    for (var t = T_MAX; t >= T_MIN; t--) h += '<option value="' + t + '"' + (t === TAHUN ? ' selected' : '') + '>' + t + '</option>';
    sel.innerHTML = h;
    sel.addEventListener('change', function () { setTahun(Number(sel.value)); });
  }
  function tahunData(man) {
    var m = /(\d{2})-(\d{2})-(\d{4})/.exec(String((man && man.sig) || ''));
    return m ? Number(m[3]) : 0;
  }
  function bersihkanTahunAktifLama() {
    /* Tahun aktif berganti (mis. 2026 → 2027): buang cache perangkat milik tahun aktif sebelumnya. */
    if (ARSIP) return Promise.resolve();
    var mk = null;
    try { mk = localStorage.getItem('dsb_aktif_th'); } catch (e) { return Promise.resolve(); }
    if (mk && mk !== String(T_AKTIF)) {
      try {
        var del = [];
        for (var i = 0; i < localStorage.length; i++) {
          var k = localStorage.key(i);
          if (!/^t\d{4}_/.test(k) && !/^(dsb_theme|pantau_tema_v1|dsb_op_tok_v1|dsb_tahun|dsb_monev|dsb_aktif_th)$/.test(k)) del.push(k);
        }
        del.forEach(function (k) { localStorage.removeItem(k); });
      } catch (e) {}
      return IDB.delPrefix('', '').then(function () { try { localStorage.setItem('dsb_aktif_th', String(T_AKTIF)); } catch (e) {} });
    }
    try { localStorage.setItem('dsb_aktif_th', String(T_AKTIF)); } catch (e) {}
    return Promise.resolve();
  }
  domReady().then(function () {
    var sel = document.getElementById('tahun-sel');
    isiPemilih(sel);
  });

  var _manHas = false;
  function kosongkan(man) {
    /* Tahun ini belum punya data di server: aplikasi berjalan kosong agar Operator bisa masuk dan mengunggah ke tahun ini. */
    STALE = true;
    if (man) { man.hasServerData = false; man.sig = ''; man.history = []; }
    window.DSB_TAHUN.kosong = true;
    domReady().then(function () {
      var sel = document.getElementById('tahun-sel');
      if (!sel || !sel.parentNode || document.getElementById('kosong-badge')) return;
      var b = document.createElement('span');
      b.className = 'days-badge warn'; b.id = 'kosong-badge';
      b.textContent = 'Data TA ' + TAHUN + ' belum diunggah · Operator dapat mengunggah';
      sel.parentNode.insertBefore(b, sel.nextSibling);
    });
  }
  window.DSB = {
    start: function () {
      bersihkanTahunAktifLama().then(loadManifest).then(function (man) {
        var td = tahunData(man);
        if ((td && td < TAHUN) || man._kosong) kosongkan(man);
        _manHas = !!man.hasServerData;
        return (STALE ? Promise.resolve() : pulihLive(man)).then(function () { return man; });
      }).then(function (man) {
        var h = man.h || {};
        return Promise.all([
          getStatic('base.json', h.base || '0'),
          seedLocal(man)
        ]);
      }).then(function (a) {
        /* Server belum punya dataset tahun ini dan data bawaan milik tahun lain: tampil kosong. */
        var bt = tahunData({ sig: a[0] && a[0].const && a[0].const.BASE && a[0].const.BASE.ts });
        if (!STALE && !_manHas && bt && bt !== TAHUN) kosongkan(null);
        if (STALE && a[0] && a[0].const) {
          /* Tahun baru: buang data bawaan tahun lama (baris dan audit), pertahankan daftar satker dan master kode. */
          var c0 = a[0].const;
          c0.ROWS0 = [];
          c0.BASE = { src: 'Belum ada data', ts: '', raw: 0 };
          c0.AUD0 = { n: 0, c: (c0.AUD0 && c0.AUD0.c || []).map(function () { return 0; }), over: [] };
        }
        injectConsts(a[0]); injectConsts({ let: { ADKS: {} } });   /* ADKS diisi dari POK */
        /* Simpanan ADK SatuDJA lama di perangkat tidak dipakai lagi. */
        IDB.delPrefix('s:adk', ''); IDB.delPrefix('live:adk', '');
        return domReady();
      }).then(function () {
        var blocks = Array.prototype.slice.call(document.querySelectorAll('script[type="text/x-dsb"]'));
        blocks.forEach(function (b) {
          var s = document.createElement('script');
          s.textContent = b.textContent;
          b.parentNode.insertBefore(s, b);
          b.parentNode.removeChild(b);
        });
        window.__DSB_RUN = true;
        if ('requestIdleCallback' in window) requestIdleCallback(checkLive, { timeout: 2500 }); else setTimeout(checkLive, 1200);
        pantauSegar();
        /* Hangatkan server hanya bila ada sesi Operator (pengunjung biasa tidak membutuhkan server). */
        try { if (API_OK && sessionStorage.getItem('dsb_op_tok_v1')) setTimeout(function () { apiGet({ action: 'ping' }).catch(function () {}); }, 800); } catch (e) {}
      }).catch(function (e) {
        showFatal(e);
      });
    }
  };
})();
