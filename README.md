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
