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
  var DATA = String(C.DATA_BASE || 'data/');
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
            var rq = db.transaction('kv', 'readonly').objectStore('kv').get(k);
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
            tx.objectStore('kv').put(v, k);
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
              if (String(c.key).indexOf(prefix) === 0 && c.key !== keep) st.delete(c.key);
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
  function dataOf(name) {
    if (live[name]) return Promise.resolve(live[name]);
    return loadManifest().then(function (m) { return getStatic(FILE[name], (m.ver || {})[name] || '0'); });
  }
  var _vchkDone = false;
  function checkLive() {
    if (_vchkDone || !API_OK) return;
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
      if (token) return apiPost('getInitialServerData', [token, csig]);   // Operator: diverifikasi server
      subscribe('dataset', ok, function () { return buildInitial(''); });
      return buildInitial(csig);
    },
    getAdkDatasets: function (args, ok) {
      if (args[0]) return apiPost('getAdkDatasets', [args[0]]);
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

  function dispatch(name, args, ok, fail) {
    Promise.resolve().then(function () {
      if (IMPL[name]) return IMPL[name](args, ok);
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
  window.DSB = {
    start: function () {
      loadManifest().then(function (man) {
        var h = man.h || {};
        return Promise.all([
          getStatic('base.json', h.base || '0'),
          getStatic('adk-base.json', h.adkbase || '0'),
          seedLocal(man)
        ]);
      }).then(function (a) {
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
      }).catch(showFatal);
    }
  };
})();
