# Dashboard Anggaran ATR/BPN Sulawesi Selatan — versi statis (GitHub Pages)

Tampilan, fitur, dan data sama dengan dashboard Apps Script. Bedanya:

- **Halaman** disajikan GitHub Pages (cepat, tanpa banner Apps Script).
- **Data publik** dibaca dari berkas `data/*.json` (dimampatkan GitHub, disimpan di perangkat).
- **Apps Script** hanya dipakai untuk login Operator, unggah SP2D/POK/PNBP, dan menerbitkan data baru.

## Isi folder

| Berkas | Fungsi |
|---|---|
| `index.html` | Aplikasi (identik dengan dashboard asli) |
| `adaptor.js` | Pengganti `google.script.run` → `fetch` ke API |
| `config.js` | **Satu-satunya yang perlu diisi:** `API_URL` (alamat `/exec`) |
| `data/` | Data publik (dihasilkan otomatis, jangan diedit tangan) |
| `pustaka/` | Pustaka PDF, PowerPoint, Excel, ZIP, dan grafik; versi dan sidik jari di `pustaka/VERSI.txt` |
| `vercel.json` | Header keamanan situs di Vercel (CSP masih mode laporan) |
| `tools/pull-data.js` | Menarik data publik dari API (per tahun bila server mendukung) |
| `apps-script/Situs.gs` | Seluruh kode server Apps Script: pintu masuk dan API situs dengan data per tahun anggaran |
| `apps-script/appsscript.json` | Pengaturan project Apps Script; izinnya hanya Google Drive (menyimpan data) dan permintaan keluar (`imporData2026`) |
| `.github/workflows/sync-data.yml` | Sinkron otomatis tiap ±20 menit |

## Keamanan

- Tidak ada token, kata sandi, atau kode Operator di repository ini. Semuanya hanya ada di Script Properties Apps Script.
- Data pribadi pejabat (KPA, Bendahara, PPSPM, NPWP, email) tidak dimuat di data publik. Data itu hanya ada di ADK, yang tidak ditarik oleh `pull-data.js` dan hanya dilayani server kepada Operator yang sudah masuk.
- **Kode per Operator**: kode yang dipasang lewat `pasangKodeOperator()` adalah kode **Pengelola**. Pengelola menambah, mengganti, dan mencabut kode Operator lain di dialog Operator (bagian **Kelola Operator**, paling banyak 25). Kode dibuat acak oleh server, tampil sekali, dan hanya hash-nya yang disimpan.
- **Catatan perubahan**: setiap simpanan ke server dicatat dengan nama Operator (500 terakhir) dan hanya dapat dibaca Operator. Riwayat unggahan yang terbit di situs tetap berisi `operator`, tanpa nama orang.
- Sesi Operator berlaku paling lama 12 jam dan hanya di tab tempat masuk; tombol "Keluar di Browser Ini" juga mencabutnya di server.
- Permintaan umum ke server dilayani lewat cache 10 menit yang kuncinya memuat versi data, jadi unggahan baru tetap langsung terlihat.
- Jangan menambahkan halaman HTML (`HtmlService`) ke project Apps Script ini, karena fungsi pengelola seperti `pasangKodeOperator()` akan dapat dipanggil pengunjung.
- Email pengunggah disamarkan; tautan Drive berkas mentah hanya untuk Operator.

## Memperbarui data

Operator mengunggah seperti biasa di dashboard. Data baru tampil di pengunjung:
1. langsung (±2 menit) lewat pengecekan versi ke API, dan
2. permanen di GitHub Pages setelah sinkron otomatis (≤ ±20 menit), atau jalankan manual:
   tab **Actions → Sinkron data dashboard → Run workflow**.

Secara manual dari komputer: `node tools/pull-data.js` lalu `git add data`, `git commit`, `git push`.

## Ganti tahun anggaran (2020–2027)

- Pemilih tahun ada di bagian atas dashboard. Tahun aktif (`TAHUN_AKTIF` di `config.js`) dibaca dari `data/`; tahun lain dari `data/<tahun>/`. Semua folder ini diisi otomatis oleh sinkron (`tools/pull-data.js`).
- **Server per tahun** (`apps-script/Situs.gs`): server menyimpan data tiap tahun anggaran terpisah. Unggahan Operator (SP2D, POK, PNBP, Fisik SHAT, Fisik ILASPP, UP dan TUP, Realisasi per Bulan, Realisasi Akrual) masuk ke **tahun yang sedang dipilih**. Server menolak berkas yang tanggalnya milik tahun lain (data Januari–Maret tahun berikutnya tetap diterima sebagai laporan akhir).
- **Tahun yang dibuka pertama kali**: bila pengunjung belum memilih tahun, situs membuka tahun terbaru yang sudah punya data SP2D dan tidak melewati tahun kalender (`data/tahun.js`, ditulis otomatis saat sinkron), bukan tahun aktif yang masih kosong.
- **Data server tersimpan di perangkat**: data terbaru yang sudah diambil dari server disimpan di browser dan dipakai lagi saat halaman dimuat ulang, sehingga tampilan tidak kembali ke berkas situs yang lebih lama. Server dicek paling sering tiap `VER_CHECK_SEC` detik.
- **Target RPD** di Ringkasan, Analisis DIPA, dan detail Rincian tidak memuat pagu terblokir: rencana bulanan tiap item dikali porsi pagunya yang tidak diblokir.
- **Early Warning: Perlu Perhatian Satker** menghitung sembilan peringatan: realisasi melebihi pagu, serapan di bawah target RPD, sisa belanja pegawai, kontrak lewat tanggal, kontrak jatuh tempo, SHAT tertinggal dari keuangan, akrual belum SP2D, SPM negatif, dan data yang usang. Ambangnya di `EW_AMBANG` (`index.html`); bisa disaring per satker dan diekspor ke Excel.
- Tahun yang belum punya data tampil kosong dengan lencana "Data TA … belum diunggah"; Operator tetap bisa masuk dan mengunggah. Setelah unggah, data langsung tampil dari server dan tersinkron ke situs pada putaran sinkron berikutnya (±20 menit).
- Tab Realisasi Akrual: Operator mengunggah lewat **Update data** (berkas *Ketersediaan Dana 16 Segmen SAKTI* dari MyIntress). Bila sudah masuk sebagai Operator, hasilnya otomatis **disimpan ke server per tahun** (atau klik **Simpan ke server**), sehingga terlihat semua pengguna saat halaman dibuka dan ikut tersinkron ke `data/akrual-sulsel.json` (tahun aktif) atau `data/<tahun>/akrual-sulsel.json`. Tanpa masuk Operator, hasilnya hanya tersimpan di peramban itu. **Unduh JSON** tetap tersedia sebagai cadangan; sinkron tidak menimpa berkas situs yang tanggal unduhnya lebih baru dari data server.
- **Akrual 16 segmen**: satu-satunya sumber data akrual adalah berkas *Ketersediaan Dana (Sisa Pagu Anggaran) 16 Segmen SAKTI* (satu berkas per satker, boleh banyak sekaligus atau .zip). Laporan Ketersediaan Dana 12 segmen tidak dipakai lagi dan ditolak saat diunggah. Akrual dan lock pagu tampil tepat per RO, komponen, sub komponen, dan item; menu SHAT dan Rincian memakai angka yang sama. Akun penerimaan (awalan 4) dilewati, dan berkas yang pagunya di bawah 90% pagu satker ditolak karena biasanya hanya memuat satu kode COA. Rinciannya disimpan di `d16` dan tiap satker bertanda `seg:16`; data satker tanpa keduanya dibuang saat dimuat (`akBersih` di `index.html`), sehingga satker itu tampil belum punya data akrual.
- **Rincian item akrual**: klik RO membuka Komponen > Sub Komponen > Akun, dan klik akun membuka itemnya. Uraian dan volume item diambil dari POK dengan mencocokkan pagu efektif item dalam satker, RO, komponen, sub komponen, akun, dan sumber dana yang sama. Tanda ≈ berarti beberapa item berpagu sama sehingga uraiannya perkiraan; item yang tidak cocok tampil dengan nomornya saja. Cetak mengikuti baris yang dibuka, dan Export memuat lembar **Rincian Item**.
- **Koreksi SP2D pada akrual**: akrual tiap kode COA (tanpa RO dan item) dihitung minimal sebesar realisasi SP2D-nya, karena SP2D tidak terbit tanpa SPM sedangkan berkas Ketersediaan Dana kadang belum memuat sebagian SPM. Kode yang dikoreksi bertanda ▲ dan daftarnya ada di panel **Koreksi SP2D** (juga di Export dan Cetak). Berlaku di Realisasi Akrual, SHAT ASN Kategori 3, dan Rincian. Hanya koreksi tampilan (`akKoreksi` di `index.html`): data yang disimpan ke server dan `data/akrual-sulsel.json` tetap angka SAKTI asli.
- **POK (Data Detail Penganggaran SAKTI)** menjadi sumber semua angka di Analisis DIPA (item, pagu, blokir, RPD belanja per bulan, PLN). Operator mengunggah `.csv` per satker atau satu `.zip` lewat tombol **POK**. Situs mencocokkan pagu efektif POK dengan pagu dashboard tahun terpilih; satker yang berbeda, atau berkas yang rencana bulanannya tidak sama dengan TOTAL, tidak diterapkan. Hasilnya disimpan ke server (`savePok`) dan sinkron ke `data[/<tahun>]/pok.json`. Urutan unggah: SP2D dulu, baru POK. **ADK SatuDJA tidak dipakai lagi**: nama RO dari master kode (`base.json`), nama subkomponen dari POK, nama komponen dari kamus `NAMA_KOMP` di `index.html`.
- **Lock pagu (revisi berjalan)**: Operator mengunggah POK revisi yang sedang diproses di SAKTI lewat tombol **POK Revisi**. Tab **Lock Pagu** menghitung penurunan pagu efektif (jumlah − blokir) per item belanja non-pegawai antara POK berlaku dan POK revisi; belanja pegawai (51) dan item terblokir tidak dihitung. Revisi disimpan di data POK yang sama (`rev`), jadi tidak perlu perubahan server. Usulan yang sudah terbit (nomor `A..` tidak lebih besar daripada `B..` POK berlaku, mis. A18 dan B18) diabaikan di semua menu, ditolak saat diunggah, dan dibuang dari server pada penyimpanan POK berikutnya; jadi lock hilang otomatis setelah POK berlaku hasil revisi diunggah.
- **Menu Operator di sidebar**: memuat semua data yang perlu diunggah (SP2D, Realisasi Akrual, Kontrak, PNBP, Fisik SHAT, Fisik ILASPP, UP dan TUP, POK, POK Revisi, SP2D akhir bulan lalu, Realisasi per Bulan) beserta tanggal data terakhir; yang melewati batas wajar bertanda kuning, dengan aturan yang sama seperti Early Warning (`dataUmur`). Menu ini dan semua tombol unggah di dalam halaman (Update data, POK, Fisik SHAT, dan lainnya; kelas `op-only`) hanya tampil bila sesi Operator terverifikasi server (`body.op-on`). Penjagaan sebenarnya tetap di server, yang menolak penyimpanan tanpa sesi Operator.
- **Pemeriksaan unggahan SP2D**: situs dan server menolak berkas yang satkernya kurang dari data aktif (dihitung dari baris data), yang waktu unduhnya lebih lama, atau yang waktu unduhnya tidak terbaca. Kembali ke versi lama tetap bisa lewat Riwayat Pembaruan.
- **Mengganti data pembanding bulan lalu**: bila riwayat memuat unggahan bulan itu yang lebih baru dari data pembanding, menu Rincian menampilkan peringatan beserta tombol penggantinya (khusus Operator).
- **Menu Rincian (format Laporan Ketersediaan Dana Detail)**: satu tabel bertingkat Program → Kegiatan → KRO → RO → Komponen → Sub Komponen dengan kolom Pagu Revisi, Lock Pagu (POK revisi), Realisasi SP2D Periode Lalu / Periode Ini / s.d. Periode, %, Sisa Anggaran, dan Realisasi Akrual (MyIntress Ketersediaan Dana 16 Segmen SAKTI, tepat di semua tingkat). Periode Lalu berasal dari snapshot realisasi akhir bulan (`bulan`): server menyimpannya otomatis setiap kali SP2D diunggah (`saveUploadedDataset`), dan Operator dapat mengisi bulan sebelumnya dari berkas SP2D akhir bulan lalu (`saveBulanSnapshot`, data aktif tidak berubah). Disinkron ke `data[/<tahun>]/bulan.json`.
- Menu Monitoring Kontrak: Operator mengunggah berkas **Monitoring Data Kontrak** (.xlsx) dari MyIntress lewat **Update data**; bila sudah masuk sebagai Operator hasilnya otomatis disimpan ke server per tahun (`saveKontrak`), sinkron ke `data[/<tahun>]/kontrak.json`. Nama badan usaha ditampilkan; nama penyedia lain, yang tampaknya perorangan, disamarkan server untuk umum (`sit_samarKontrak_`) dan hanya terlihat lengkap oleh Operator. Bila sebuah usaha ikut tersamar, tambahkan namanya ke `SITUS_USAHA_DIKENAL` di `Situs.gs`. Nomor register penyedia tidak dibaca maupun disimpan. Sumber dana tidak ada di berkas kontrak, jadi diturunkan dari komitmen SAKTI per kode COA (data Realisasi Akrual). Tombol **Cetak** membuat PDF F4 lanskap sesuai filter.
- **Menu ILASPP**: realisasi fisik (pengukuran bidang tanah, hektare) dan keuangan ILASPP per kantor. Target POK dihitung dari volume RO `6413.QAB.U29` bersumber dana B; target dan realisasi laporan diunggah Operator lewat **Update fisik** (`saveIlaspp`), sinkron ke `data[/<tahun>]/ilaspp.json`. Berkasnya boleh Excel atau CSV dengan kolom Satuan Kerja, Target Fisik, dan Realisasi Fisik, serta tanggal posisi data di atas tabel; tombol **Format isian fisik** membuat contohnya. Kantor yang tidak ada di laporan tampil "belum dilaporkan" dan tidak ikut dihitung di capaian. Keuangan dihitung dari Realisasi Akrual untuk semua belanja bersumber dana B, sehingga sama dengan menu itu dan tidak dipakai sebagai capaian fisik.
- **Menu UP dan TUP**: pertanggungjawaban uang persediaan per satker. Operator mengunggah laporan **Karwas UP Per Satker** dan **Karwas TUP Per Satker** (.xlsx) dari MyIntress menu Bendahara lewat **Update data** (`saveUpTup`), sinkron ke `data[/<tahun>]/uptup.json`. Keduanya disimpan terpisah, jadi mengunggah salah satu tidak menghapus yang lain. MyIntress tidak membuat Excel untuk laporan kosong; untuk itu ada tombol **TUP kosong**. Status Nihil berarti total UP dikurangi GUP Nihil dan setoran sama dengan Rp 0. Berkas ditolak bila sisa di laporan berbeda dengan hasil hitung atau tanggal UP-nya milik tahun lain.
- **Pindah ke tahun anggaran baru**: ubah `TAHUN_AKTIF` di `config.js` dan `SITUS_TAHUN_AKTIF` di Script Properties server. Data tahun lama tetap di server dan disinkron ke `data/<tahun>/`.
- `tools/arsip-tahun.js` masih bisa dipakai untuk menyalin `data/` ke `data/<tahun>/` secara manual (mis. saat server lama satu tahun masih dipakai).
