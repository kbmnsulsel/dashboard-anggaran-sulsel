# Dashboard Anggaran Sulsel — versi statis (GitHub Pages)

Tampilan, fitur, dan data sama dengan dashboard Apps Script. Bedanya:

- **Halaman** disajikan GitHub Pages (cepat, tanpa banner Apps Script).
- **Data publik** dibaca dari berkas `data/*.json` (dimampatkan GitHub, disimpan di perangkat).
- **Apps Script** hanya dipakai untuk login Operator, unggah SP2D/ADK/PNBP, dan menerbitkan data baru.

## Isi folder

| Berkas | Fungsi |
|---|---|
| `index.html` | Aplikasi (identik dengan dashboard asli) |
| `adaptor.js` | Pengganti `google.script.run` → `fetch` ke API |
| `config.js` | **Satu-satunya yang perlu diisi:** `API_URL` (alamat `/exec`) |
| `data/` | Data publik (dihasilkan otomatis, jangan diedit tangan) |
| `tools/pull-data.js` | Menarik data publik dari API |
| `.github/workflows/sync-data.yml` | Sinkron otomatis tiap ±20 menit |

## Keamanan

- Tidak ada token, kata sandi, atau kode Operator di repository ini. Semuanya hanya ada di Script Properties Apps Script.
- Data pribadi pejabat (KPA, Bendahara, PPSPM, NPWP, email) dikosongkan di data publik; `pull-data.js` menolak menyimpan bila ada yang terisi.
- Email pengunggah disamarkan; tautan Drive berkas mentah hanya untuk Operator.

## Memperbarui data

Operator mengunggah seperti biasa di dashboard. Data baru tampil di pengunjung:
1. langsung (±2 menit) lewat pengecekan versi ke API, dan
2. permanen di GitHub Pages setelah sinkron otomatis (≤ ±20 menit), atau jalankan manual:
   tab **Actions → Sinkron data dashboard → Run workflow**.

Secara manual dari komputer: `node tools/pull-data.js` lalu `git add data`, `git commit`, `git push`.

## Ganti tahun anggaran (2020–2027)

- Pemilih tahun ada di bagian atas dashboard. Tahun aktif (`TAHUN_AKTIF` di `config.js`) dibaca dari `data/` (disinkron dari Apps Script); tahun lain dibaca dari arsip `data/<tahun>/` dan bersifat **hanya baca** (unggah Operator ditolak).
- Tahun tanpa arsip menampilkan pesan "Data tahun … belum tersedia". Tab Realisasi Akrual tetap bisa diisi lewat tombol **Update data**, lalu **Unduh JSON** dan simpan sebagai `data/<tahun>/akrual-sulsel.json`.
- **Pindah ke tahun anggaran baru** (mis. 2026 → 2027), urutannya:
  1. `node tools/arsip-tahun.js 2026` lalu commit dan push `data/2026/` (menyalin data tahun berjalan menjadi arsip).
  2. Ubah `TAHUN_AKTIF: 2027` di `config.js`, commit, push.
  3. Operator mengunggah data 2027 seperti biasa (SP2D, ADK, PNBP). Sebelum data 2027 masuk, tahun 2027 menampilkan "belum tersedia" (bukan data 2026).
- Arsip tahun lama dapat dipasang dengan cara yang sama: letakkan berkas data publik tahun itu di `data/<tahun>/` (`manifest.json`, `dataset.json`, `adk.json`, `base.json`, `adk-base.json`, `pnbp.json`, `shat3.json`, `monthly.json`, `paparan-aset.txt`, opsional `akrual-sulsel.json`).
