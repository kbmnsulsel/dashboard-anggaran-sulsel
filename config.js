window.APP_CONFIG = {
  /* URL Web App Apps Script (…/exec). Satu-satunya nilai yang perlu diisi; bukan rahasia. */
  API_URL: "https://script.google.com/macros/s/AKfycbyqUmpMVhxEu09voq7_zkbgTEXsA7n_uDSFNn3qd4LlNIRR85sPkp2zY-07rQ6Jyf1Z4Q/exec",
  /* Tahun anggaran: data/ = tahun aktif (disinkron dari Apps Script); tahun lain dibaca dari arsip data/<tahun>/ */
  TAHUN_AKTIF: 2027,
  /* Tahun yang dibuka pertama kali: otomatis tahun terbaru yang sudah punya data (data/tahun.js, ditulis saat sinkron), paling tinggi tahun kalender. */
  TAHUN_MIN: 2020,
  TAHUN_MAX: 2027,
  DATA_BASE: "data/",
  VER_CHECK_SEC: 30
};
