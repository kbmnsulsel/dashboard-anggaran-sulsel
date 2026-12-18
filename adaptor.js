/* ============================================================================
 * adaptor.js — Penyambung frontend statis (GitHub Pages) ke REST API Apps Script
 * ----------------------------------------------------------------------------
 * Kode dashboard asli memanggil `google.script.run.namaFungsi(...)`. Berkas ini
 * meniru antarmuka itu memakai fetch(), sehingga kode asli tidak perlu diubah.
 *
 *  - Data BACA (dataset, ADK, realisasi bulanan, PNBP, SHAT3, aset Paparan)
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
  /* ---------- Tahun anggaran: tahun aktif = folder data/ (disinkron dari Apps Script); tahun lain = arsip data/<tahun>/ ---------- */
  var T_AKTIF = Number(C.TAHUN_AKTIF) || new Date().getFullYear(), T_MIN = Number(C.TAHUN_MIN) || 2020, T_MAX = Number(C.TAHUN_MAX) || T_AKTIF;
  function pilihTahun() {
    var t = NaN;
    try { t = parseInt(new URLSearchParams(location.search).get('tahun'), 10); } catch (e) {}
    if (!(t >= T_MIN && t <= T_MAX)) { try { t = parseInt(localStorage.getItem('dsb_tahun'), 10); } catch (e) { t = NaN; } }
    return (t >= T_MIN && t <= T_MAX) ? t : T_AKTIF;
  }
  var TAHUN = pilihTahun(), ARSIP = TAHUN !== T_AKTIF;
  var DATA = ARSIP ? DATA0 + TAHUN + '/' : DATA0;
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
  var NAMES = ['dataset', 'adk', 'shat3', 'monthly', 'pnbp', 'history'];
  var FILE = { dataset: 'dataset.json', adk: 'adk.json', shat3: 'shat3.json', monthly: 'monthly.json', pnbp: 'pnbp.json' };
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
  function apiPost(fn, args) {
    if (!API_OK) return Promise.reject(new Error('Alamat API belum diisi di config.js.'));
    return jfetch(API, {
      method: 'POST', redirect: 'follow',
      /* text/plain agar tidak memicu preflight CORS (Apps Script tidak menjawab OPTIONS) */
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify({ fn: fn, args: args })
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
      return jfetch(DATA + file + '?v=' + encodeURIComponent(ver)).then(function (r) {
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
  function checkLive() {
    if (_vchkDone || !API_OK || ARSIP) return;
    _vchkDone = true;
    var last = 0;
    try { last = Number(localStorage.getItem(LS_VCHK) || 0); } catch (e) {}
    if (Date.now() - last < VCHK_MS) return;
    loadManifest().then(function (m) {
      return apiGet({ action: 'ver' }).then(function (r) {
        try { localStorage.setItem(LS_VCHK, String(Date.now())); } catch (e) {}
        if (!r || !r.success || !r.data || !r.data.ver) return;
        var lv = r.data.ver, mv = m.ver || {}, jobs = [];
        NAMES.forEach(function (n) {
          if (lv[n] != null && String(lv[n]) !== String(mv[n])) {
            jobs.push(apiGet({ action: 'live', name: n, v: lv[n] }).then(function (x) {
              if (x && x.success && x.data) { live[n] = x.data; notify(n === 'history' ? 'dataset' : n); }
            }, function () {}));
          }
        });
        return Promise.all(jobs);
      });
    }).catch(function () { _vchkDone = false; });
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

  var IMPL = {
    getInitialServerData: function (args, ok) {
      var token = args[0], csig = args[1];
      if (token && !ARSIP) return apiPost('getInitialServerData', [token, csig]);   // Operator: diverifikasi server
      subscribe('dataset', ok, function () { return buildInitial(''); });
      return buildInitial(csig);
    },
    getAdkDatasets: function (args, ok) {
      if (args[0] && !ARSIP) return apiPost('getAdkDatasets', [args[0]]);
      var build = function () { return dataOf('adk').then(function (d) { return okEnv({ adk: d.adk || {} }); }); };
      subscribe('adk', ok, build);
      return build();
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
      return apiGet({ action: 'compare', t: args[0], p: args[1] || '' });
    },
    getPaparanBaseline: function (args) {
      return apiGet({ action: 'baseline', id: args[0], sat: args[1] });
    }
  };

  var BACA_SAJA = /^(get|verify|login|logout|ping|check|auth|compare)/i;
  function dispatch(name, args, ok, fail) {
    Promise.resolve().then(function () {
      if (IMPL[name]) return IMPL[name](args, ok);
      if (ARSIP && !BACA_SAJA.test(name)) throw new Error('Anda sedang membuka arsip tahun ' + TAHUN + '. Unggah dan perubahan data hanya untuk tahun aktif (' + T_AKTIF + '). Pilih tahun ' + T_AKTIF + ' di bagian atas.');
      return apiPost(name, args);
    }).then(function (r) {
      if (ok) ok(r);
    }, function (e) {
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
    if (t === T_AKTIF) u.searchParams.delete('tahun'); else u.searchParams.set('tahun', String(t));
    var nu = u.toString();
    if (nu === location.href) location.reload(); else location.href = nu;
  }
  function isiPemilih(sel) {
    if (!sel) return;
    var h = '';
    for (var t = T_MAX; t >= T_MIN; t--) h += '<option value="' + t + '"' + (t === TAHUN ? ' selected' : '') + '>' + t + (t === T_AKTIF ? ' (aktif)' : '') + '</option>';
    sel.innerHTML = h;
    sel.addEventListener('change', function () { setTahun(Number(sel.value)); });
  }
  function kosong(msg) {
    domReady().then(function () {
      var d = document.createElement('div');
      d.id = 'tahun-kosong';
      d.setAttribute('style', 'position:fixed;inset:0;z-index:99999;display:flex;align-items:center;justify-content:center;padding:24px;background:#0f172a;color:#e5e7eb;font-family:system-ui,sans-serif');
      var b = document.createElement('div');
      b.setAttribute('style', 'max-width:520px;text-align:center;line-height:1.55');
      var h = document.createElement('h2'); h.textContent = 'Data tahun ' + TAHUN + ' belum tersedia'; h.setAttribute('style', 'margin:0 0 10px;font-size:22px');
      var p = document.createElement('p'); p.textContent = msg; p.setAttribute('style', 'margin:0 0 16px;color:#cbd5e1');
      var l = document.createElement('label'); l.textContent = 'Tahun anggaran: '; l.setAttribute('style', 'margin-right:6px');
      var s = document.createElement('select'); s.id = 'tahun-sel-kosong'; s.setAttribute('style', 'padding:6px 10px;border-radius:8px;font-size:15px');
      l.appendChild(s); b.appendChild(h); b.appendChild(p); b.appendChild(l); d.appendChild(b); document.body.appendChild(d);
      isiPemilih(s);
    });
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
    if (ARSIP && sel && sel.parentNode) {
      var b = document.createElement('span');
      b.className = 'days-badge warn'; b.id = 'arsip-badge';
      b.textContent = 'Arsip TA ' + TAHUN + ' · hanya baca';
      sel.parentNode.insertBefore(b, sel.nextSibling);
    }
  });

  window.DSB = {
    start: function () {
      bersihkanTahunAktifLama().then(loadManifest).then(function (man) {
        var td = tahunData(man);
        if (td && td < TAHUN && !ARSIP) {
          /* Tahun aktif belum punya data: jalankan aplikasi dalam keadaan kosong agar Operator bisa masuk dan mengunggah. */
          STALE = true; man.hasServerData = false; man.sig = ''; man.history = [];
          window.DSB_TAHUN.kosong = true;
          domReady().then(function () {
            var sel = document.getElementById('tahun-sel');
            if (!sel || !sel.parentNode) return;
            var b = document.createElement('span');
            b.className = 'days-badge warn'; b.id = 'kosong-badge';
            b.textContent = 'Data TA ' + TAHUN + ' belum diunggah · Operator dapat mengunggah';
            sel.parentNode.insertBefore(b, sel.nextSibling);
          });
        } else if (td && td < TAHUN) throw Object.assign(new Error('Data yang tersedia masih tahun ' + td + '.'), { kosong: 'Data tahun ' + TAHUN + ' belum diunggah oleh Operator (data terakhir tahun ' + td + '). Pilih tahun ' + td + ' untuk melihat data yang ada.' });
        var h = man.h || {};
        return Promise.all([
          getStatic('base.json', h.base || '0'),
          getStatic('adk-base.json', h.adkbase || '0'),
          seedLocal(man)
        ]);
      }).then(function (a) {
        if (STALE && a[0] && a[0].const) {
          /* Tahun baru: buang data bawaan tahun lama (baris dan audit), pertahankan daftar satker dan master kode. */
          var c0 = a[0].const;
          c0.ROWS0 = [];
          c0.BASE = { src: 'Belum ada data', ts: '', raw: 0 };
          c0.AUD0 = { n: 0, c: (c0.AUD0 && c0.AUD0.c || []).map(function () { return 0; }), over: [] };
        }
        if (STALE && a[1] && a[1].let && a[1].let.ADKS) a[1].let.ADKS = {};
        injectConsts(a[0]); injectConsts(a[1]);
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
        /* Hangatkan server hanya bila ada sesi Operator (pengunjung biasa tidak membutuhkan server). */
        try { if (API_OK && localStorage.getItem('dsb_op_tok_v1')) setTimeout(function () { apiGet({ action: 'ping' }).catch(function () {}); }, 800); } catch (e) {}
      }).catch(function (e) {
        if (e && e.kosong) return kosong(e.kosong);
        if (ARSIP && /HTTP 404/.test(String(e && e.message))) return kosong('Arsip tahun ' + TAHUN + ' belum dipasang di situs ini. Arsip dibuat dengan alat "Arsipkan tahun" (lihat README) setelah data tahun itu lengkap.');
        showFatal(e);
      });
    }
  };
})();
