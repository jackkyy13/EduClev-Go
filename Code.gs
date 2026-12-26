/**
 * EduClev Go — Code.gs (Google Apps Script backend)
 * ============================================================
 * Backend untuk PWA EduClev Go: ojek (Gandeng), makanan (Tumbas),
 * barang/print/titip (Anter), dan jasa tenaga (Gawei).
 *
 * ARSITEKTUR 3 SPREADSHEET TERPISAH (biar GAS tetap ringan):
 *   1. DB_Master_Config : Config_Zona, Config_Tarif, Titik_Populer, Promo_EduClev, Kontak_Bantuan
 *      (dibaca via CacheService, TTL 300 detik)
 *   2. DB_Users_Mitra   : Users, Mitra
 *   3. DB_Transaksi     : Orders, Pencairan_Saldo, Ulasan_Feedback
 *
 * SCRIPT PROPERTIES (wajib diisi sebelum deploy):
 *   DB_MASTER_ID  = ID spreadsheet DB_Master_Config
 *   DB_USERS_ID   = ID spreadsheet DB_Users_Mitra
 *   DB_TXN_ID     = ID spreadsheet DB_Transaksi
 *   ADMIN_TOKEN   = token rahasia admin (untuk endpoint admin_*)
 *   ADMIN_WA      = nomor WA admin, format 62xxxxxxxxxx (opsional, tampil di config)
 *   SALT          = kata acak untuk hashing PIN (opsional, tapi sangat disarankan)
 *
 * DEPLOY:
 *   1. Jalankan sekali fungsi setupSheets() dari editor (buat header + contoh config).
 *   2. Deploy > New deployment > Web app > Execute as: Me; Who has access: Anyone.
 *   3. Isi URL .../exec ke APP_CONFIG.gasUrl di index.html. Layar pengaturan
 *      disembunyikan dari pengguna: buka <URL aplikasi>#pengaturan, atau
 *      ketuk judul "Akun" 5x cepat untuk menampilkannya.
 */

/* =================== KONFIGURASI DASAR =================== */
const TZ = 'Asia/Jakarta';
const CACHE_KEY = 'educlev_config_v1';
const TTL_DETIK = 300;
const FAKTOR_JALAN = 1.35;

function SP() { return PropertiesService.getScriptProperties(); }
function prop(kunci, def) { return SP().getProperty(kunci) || def || ''; }

const DB_DEFS = {
  master: { idProp: 'DB_MASTER_ID' },
  users: { idProp: 'DB_USERS_ID' },
  txn: { idProp: 'DB_TXN_ID' }
};

/* Header tiap tab — jangan diubah sembarangan, aplikasi bergantung padanya. */
const HEADER = {
  Config_Zona: ['zona_id', 'nama', 'wilayah', 'pusat_lat', 'pusat_lng', 'jam_operasional', 'status_aktif', 'urutan'],
  Config_Tarif: ['layanan_id', 'nama_layanan', 'dasar_km', 'dasar_tarif', 'per_km', 'tarif_per_jam', 'min_jam', 'admin_persen', 'mitra_persen', 'keterangan'],
  Titik_Populer: ['zona_id', 'nama', 'lat', 'lng', 'jenis', 'urutan'],
  Promo_EduClev: ['judul', 'deskripsi', 'tautan_ig', 'tautan_wa', 'tautan_situs', 'qris_url', 'status'],
  Kontak_Bantuan: ['admin_wa', 'instagram', 'situs', 'jam_layanan', 'qris_url', 'keterangan'],
  Users: ['user_id', 'nama', 'no_wa', 'pin_hash', 'verify_code', 'verify_exp', 'status_akun', 'session_token', 'token_exp', 'zona_default', 'created_at', 'last_login'],
  Mitra: ['mitra_id', 'user_id', 'nama', 'no_wa', 'zona', 'jenis_layanan', 'kendaraan', 'status', 'rating', 'created_at', 'catatan_admin'],
  Orders: ['order_id', 'user_id', 'nama_pemesan', 'wa_pemesan', 'layanan', 'zona', 'alamat_jemput', 'lat_jemput', 'lng_jemput', 'alamat_tujuan', 'lat_tujuan', 'lng_tujuan', 'jarak_km', 'sumber_jarak', 'tarif', 'talangan_est', 'talangan_final', 'durasi_jam', 'jadwal_jenis', 'jadwal_waktu', 'catatan', 'status', 'mitra_id', 'mitra_nama', 'rating', 'ulasan', 'created_at', 'updated_at'],
  Pencairan_Saldo: ['cair_id', 'mitra_id', 'nama', 'no_wa', 'jumlah', 'metode', 'rekening', 'status', 'diajukan_at', 'diproses_at', 'catatan'],
  Ulasan_Feedback: ['id', 'waktu', 'jenis', 'order_id', 'user_id', 'nama', 'no_wa', 'zona', 'rating', 'isi']
};

/* =================== HTTP ENDPOINT =================== */
function doPost(e) {
  let req = {};
  try { req = JSON.parse(e.postData.contents); } catch (err) { return jsonOut({ ok: false, error: 'Body bukan JSON valid.' }); }
  return tangani(req);
}

function doGet(e) {
  const req = (e && e.parameter && e.parameter.action) ? { action: e.parameter.action } : { action: 'ping' };
  return tangani(req);
}

function tangani(req) {
  try {
    switch (req.action) {
      case 'ping':
      case 'getConfig': return jsonOut(Object.assign({ ok: true, versi: '1.1' }, getConfig()));

      /* --- Pengguna --- */
      case 'register': return jsonOut(okErr(register(req)));
      case 'verify': return jsonOut(okErr(verify(req)));
      case 'login': return jsonOut(okErr(login(req)));
      case 'createOrder': return jsonOut(okErr(createOrder(req)));
      case 'getOrders': return jsonOut(okErr(getOrders(req)));
      case 'cancelOrder': return jsonOut(okErr(cancelOrder(req)));
      case 'submitReview': return jsonOut(okErr(submitReview(req)));
      case 'submitFeedback': return jsonOut(okErr(submitFeedback(req)));

      /* --- Mitra --- */
      case 'joinMitra': return jsonOut(okErr(joinMitra(req)));
      case 'mitraCheck': return jsonOut(okErr(mitraCheck(req)));
      case 'getMitraOrders': return jsonOut(okErr(getMitraOrders(req)));
      case 'mitraTake': return jsonOut(okErr(mitraTake(req)));
      case 'mitraStatus': return jsonOut(okErr(mitraStatus(req)));
      case 'requestPencairan': return jsonOut(okErr(requestPencairan(req)));

      /* --- Admin (dilindungi ADMIN_TOKEN) --- */
      case 'adminGetPending': return jsonOut(okErr(adminGetPending(req)));
      case 'adminVerifyUser': return jsonOut(okErr(adminVerifyUser(req)));
      case 'adminSetMitra': return jsonOut(okErr(adminSetMitra(req)));
      case 'adminPayVerify': return jsonOut(okErr(adminPayVerify(req)));
      case 'adminOrderStatus': return jsonOut(okErr(adminOrderStatus(req)));
      case 'adminPencairan': return jsonOut(okErr(adminPencairan(req)));
      case 'adminGetFeedback': return jsonOut(okErr(adminGetFeedback(req)));

      default: return jsonOut({ ok: false, error: 'Aksi tidak dikenal: ' + req.action });
    }
  } catch (ex) {
    return jsonOut({ ok: false, error: String(ex && ex.message || ex) });
  }
}

function okErr(hasil) { return hasil; }
function jsonOut(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

/* =================== UTIL SHEET =================== */
function ssFor(kelompok) {
  const id = prop(DB_DEFS[kelompok].idProp);
  if (!id) throw new Error('ScriptProperties ' + DB_DEFS[kelompok].idProp + ' belum diisi.');
  return SpreadsheetApp.openById(id);
}

function tabOf(kelompok, namaTab) {
  const ss = ssFor(kelompok);
  let sh = ss.getSheetByName(namaTab);
  if (!sh) {
    if (!HEADER[namaTab]) throw new Error('Tab tidak dikenal: ' + namaTab);
    sh = ss.insertSheet(namaTab);
    sh.getRange(1, 1, 1, HEADER[namaTab].length).setValues([HEADER[namaTab]]).setFontWeight('bold');
  }
  return sh;
}

function bacaTab(namaTab, kelompok) {
  const sh = tabOf(kelompok || kelompokTab(namaTab), namaTab);
  const data = sh.getDataRange().getValues();
  if (data.length < 2) return [];
  const head = data[0].map(String);
  return data.slice(1)
    .filter((bar) => bar.join('') !== '')
    .map((bar) => {
      const o = {};
      head.forEach((h, i) => { o[h] = bar[i]; });
      return o;
    });
}

function kelompokTab(namaTab) {
  const MAP = {
    Config_Zona: 'master', Config_Tarif: 'master', Titik_Populer: 'master', Promo_EduClev: 'master', Kontak_Bantuan: 'master',
    Users: 'users', Mitra: 'users',
    Orders: 'txn', Pencairan_Saldo: 'txn', Ulasan_Feedback: 'txn'
  };
  return MAP[namaTab];
}

function tulisBaru(namaTab, obj) {
  const sh = tabOf(kelompokTab(namaTab), namaTab);
  const head = HEADER[namaTab];
  sh.appendRow(head.map((h) => (obj[h] !== undefined ? obj[h] : '')));
}

function indeksBaris(namaTab, kunci, nilai) {
  const sh = tabOf(kelompokTab(namaTab), namaTab);
  const data = sh.getDataRange().getValues();
  const head = HEADER[namaTab];
  const kol = head.indexOf(kunci);
  if (kol < 0) throw new Error('Kolom ' + kunci + ' tidak ada di ' + namaTab);
  for (let i = 1; i < data.length; i++) {
    if (String(data[i][kol]) === String(nilai)) return { sheet: sh, nomor: i + 1, obj: barisKeObj(head, data[i]) };
  }
  return null;
}

function barisKeObj(head, bar) {
  const o = {};
  head.forEach((h, i) => { o[h] = bar[i]; });
  return o;
}

function perbaruiBaris(idx, obj) {
  const head = HEADER[idx.sheet.getName()];
  const bar = idx.sheet.getRange(idx.nomor, 1, 1, head.length).getValues()[0];
  head.forEach((h, i) => { if (obj[h] !== undefined) bar[i] = obj[h]; });
  idx.sheet.getRange(idx.nomor, 1, 1, head.length).setValues([bar]);
}

function sekarang() { return Utilities.formatDate(new Date(), TZ, "yyyy-MM-dd'T'HH:mm:ss"); }
function idAcak(prefix) { return prefix + Utilities.getUuid().substring(0, 8).toUpperCase(); }
function kunci() {
  const lk = LockService.getScriptLock();
  lk.waitLock(20000);
  return lk;
}

/* =================== KEAMANAN: PIN & SESI =================== */
function hashPin(pin) {
  const salt = prop('SALT', 'educlev-go');
  const raw = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, pin + ':' + salt, Utilities.Charset.UTF_8);
  return raw.map(function (b) { return ('0' + (b & 0xFF).toString(16)).slice(-2); }).join('');
}

function tokenBaru() {
  return Utilities.getUuid() + Utilities.getUuid().replace(/-/g, '');
}

function sesiValid(token) {
  if (!token) throw new Error('Sesi tidak ada — masuk dulu.');
  /* Cache sesi 2 menit: setiap request tidak perlu membaca ulang seluruh sheet Users (jauh lebih cepat). */
  const cache = CacheService.getScriptCache();
  const kunciC = 'sesi_' + token;
  let u = null;
  const tersimpan = cache.get(kunciC);
  if (tersimpan) u = JSON.parse(tersimpan);
  else u = (indeksBaris('Users', 'session_token', token) || {}).obj || null;
  if (!u) throw new Error('Sesi tidak valid — masuk ulang.');
  const exp = String(u.token_exp || '');
  if (exp && new Date(exp.replace(' ', 'T')) < new Date()) throw new Error('Sesi kadaluarsa — masuk ulang.');
  if (u.status_akun !== 'verified') throw new Error('Akun belum terverifikasi WA.');
  if (!tersimpan) cache.put(kunciC, JSON.stringify(u), 120); // hanya sesi valid yang dicache
  return u;
}

function adminValid(token) {
  const rahasia = prop('ADMIN_TOKEN');
  if (!rahasia) throw new Error('ADMIN_TOKEN belum diatur di ScriptProperties.');
  if (String(token || '') !== rahasia) throw new Error('Token admin salah.');
  return true;
}

/** Guard: fungsi admin_* adalah endpoint Web App. Kalau ditekan tombol ▶ Jalankan
 *  dari editor, req-nya kosong — beri pesan jelas, bukan TypeError. */
function butuhPayload(req) {
  if (!req) throw new Error(
    'Fungsi ini endpoint Web App, tidak bisa dijalankan langsung pakai tombol ▶ Jalankan ' +
    '(butuh payload JSON). Untuk uji cepat dari editor, pilih fungsi TEST_admin di dropdown lalu Jalankan. ' +
    'Dari aplikasi, fungsi ini dipanggil otomatis lewat Web App dengan body {action:"...", admin_token:"...", ...}.');
  return true;
}

function normalisasiWa(wa) {
  let d = String(wa || '').replace(/\D/g, '');
  if (d.startsWith('08')) d = '62' + d.slice(2);
  else if (d.startsWith('8')) d = '62' + d;
  return d;
}

/* =================== CONFIG (dengan CacheService) =================== */
function getConfig() {
  const cache = CacheService.getScriptCache();
  const tersimpan = cache.get(CACHE_KEY);
  if (tersimpan) { try { return JSON.parse(tersimpan); } catch (e) { /* ambil ulang */ } }
  const cfg = bangunConfig();
  try { cache.put(CACHE_KEY, JSON.stringify(cfg), TTL_DETIK); } catch (e) { /* cache penuh, abaikan */ }
  return cfg;
}

function bangunConfig() {
  const zona = bacaTab('Config_Zona').filter((z) => String(z.status_aktif) !== '0');
  const tarif = bacaTab('Config_Tarif');
  const titikBar = bacaTab('Titik_Populer');
  const kontak = bacaTab('Kontak_Bantuan')[0] || {};
  const promo = bacaTab('Promo_EduClev').filter((p) => String(p.status) !== '0');

  const titik = {};
  titikBar.forEach((t) => {
    const k = t.zona_id;
    (titik[k] = titik[k] || []).push({ nama: t.nama, lat: Number(t.lat), lng: Number(t.lng), ket: t.jenis || '' });
  });

  return {
    zona: zona.length ? zona.map((z) => ({ id: z.zona_id, nama: z.nama, pusat: { lat: Number(z.pusat_lat), lng: Number(z.pusat_lng) }, jam: z.jam_operasional })) : null,
    tarif: tarif.length ? tarif.map((t) => ({ id: t.layanan_id, dasar: Number(t.dasar_tarif), perKm: Number(t.per_km), perJam: Number(t.tarif_per_jam), adminPct: Number(t.admin_persen) })) : null,
    titik: Object.keys(titik).length ? titik : null,
    kontak: {
      admin_wa: kontak.admin_wa || prop('ADMIN_WA'),
      instagram: kontak.instagram || '',
      situs: kontak.situs || '',
      qris_url: kontak.qris_url || '',
      jam: kontak.jam_layanan || ''
    },
    promo: promo.length ? promo : null
  };
}

/* =================== REGISTRASI / VERIFIKASI / LOGIN =================== */
function register(req) {
  const nama = String(req.nama || '').trim();
  const wa = normalisasiWa(req.wa);
  const pin = String(req.pin || '').replace(/\D/g, '');
  if (nama.length < 3) return { ok: false, error: 'Nama minimal 3 huruf.' };
  if (wa.length < 10) return { ok: false, error: 'Nomor WA tidak valid.' };
  if (pin.length < 4 || pin.length > 6) return { ok: false, error: 'PIN harus 4–6 angka.' };

  const lk = kunci();
  try {
    const ada = indeksBaris('Users', 'no_wa', wa);
    if (ada && ada.obj.status_akun === 'verified') return { ok: false, error: 'Nomor sudah terdaftar. Silakan masuk.' };

    const kode = String(Math.floor(100000 + Math.random() * 900000));
    const exp = Utilities.formatDate(new Date(Date.now() + 24 * 3600 * 1000), TZ, "yyyy-MM-dd' 'HH:mm:ss");
    if (ada) {
      perbaruiBaris(ada, { nama: nama, pin_hash: hashPin(pin), verify_code: kode, verify_exp: exp, status_akun: 'pending_verify' });
      return { ok: true, user_id: ada.obj.user_id, kirim_wa: true };
    }
    const user_id = idAcak('U');
    tulisBaru('Users', {
      user_id: user_id, nama: nama, no_wa: wa, pin_hash: hashPin(pin),
      verify_code: kode, verify_exp: exp, status_akun: 'pending_verify',
      zona_default: req.zona || '', created_at: sekarang()
    });
    return { ok: true, user_id: user_id, kirim_wa: true };
  } finally { lk.releaseLock(); }
}

function verify(req) {
  const wa = normalisasiWa(req.wa);
  const kode = String(req.kode || '').replace(/\D/g, '');
  const lk = kunci();
  try {
    const u = indeksBaris('Users', 'no_wa', wa);
    if (!u) return { ok: false, error: 'Akun tidak ditemukan.' };
    if (u.obj.status_akun === 'verified') return { ok: false, error: 'Akun sudah terverifikasi — tinggal masuk.' };
    if (String(u.obj.verify_code) !== kode) return { ok: false, error: 'Kode salah. Cek ulang pesan admin.' };
    const exp = String(u.obj.verify_exp || '').replace(' ', 'T');
    if (exp && new Date(exp) < new Date()) return { ok: false, error: 'Kode kedaluwarsa — minta ulang lewat WA.' };

    const token = tokenBaru();
    const tokenExp = Utilities.formatDate(new Date(Date.now() + 30 * 24 * 3600 * 1000), TZ, "yyyy-MM-dd' 'HH:mm:ss");
    perbaruiBaris(u, { status_akun: 'verified', session_token: token, token_exp: tokenExp, verify_code: '' });
    return { ok: true, token: token, nama: u.obj.nama };
  } finally { lk.releaseLock(); }
}

function login(req) {
  const wa = normalisasiWa(req.wa);
  const u = indeksBaris('Users', 'no_wa', wa);
  if (!u) return { ok: false, error: 'Belum terdaftar. Daftar dulu ya.' };
  if (String(u.obj.pin_hash) !== hashPin(String(req.pin || ''))) return { ok: false, error: 'PIN salah.' };
  perbaruiBaris(u, { last_login: sekarang() });
  if (u.obj.status_akun !== 'verified') {
    return { ok: true, status: 'pending_verify', user_id: u.obj.user_id, nama: u.obj.nama };
  }
  const token = tokenBaru();
  const tokenExp = Utilities.formatDate(new Date(Date.now() + 30 * 24 * 3600 * 1000), TZ, "yyyy-MM-dd' 'HH:mm:ss");
  perbaruiBaris(u, { session_token: token, token_exp: tokenExp });
  return { ok: true, status: 'verified', token: token, nama: u.obj.nama };
}

/* =================== ORDER =================== */
function tarifServer(layananId, km, durasiJam) {
  const T = {
    ride: { dasar: 6000, perKm: 1600, dasarKm: 2, perJam: 30000, minJam: 1 },
    food: { dasar: 5000, perKm: 1600, dasarKm: 2, perJam: 30000, minJam: 1 },
    send: { dasar: 5000, perKm: 1600, dasarKm: 2, perJam: 30000, minJam: 1 },
    labor: { dasar: 0, perKm: 0, dasarKm: 0, perJam: 30000, minJam: 1 }
  };
  const t = T[layananId];
  if (!t) throw new Error('Layanan tidak dikenal: ' + layananId);
  if (layananId === 'labor') {
    const jam = Math.max(t.minJam, Math.round(Number(durasiJam) || t.minJam));
    return { tarif: t.perJam * jam, jarak: null };
  }
  const kmX = Math.max(0, Number(km) - t.dasarKm);
  return { tarif: Math.round(t.dasar + t.perKm * kmX), jarak: Number(km) };
}

function haversineKm(a, b) {
  const R = 6371, rad = function (d) { return d * Math.PI / 180; };
  const dLat = rad(b.lat - a.lat), dLng = rad(b.lng - a.lng);
  const h = Math.pow(Math.sin(dLat / 2), 2) + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.pow(Math.sin(dLng / 2), 2);
  return 2 * R * Math.asin(Math.sqrt(h));
}

function createOrder(req) {
  const user = sesiValid(req.token);
  const o = req.order || {};
  if (!o.layanan) return { ok: false, error: 'Layanan kosong.' };

  /* Validasi ulang tarif di server: jarak pakai Haversine × faktor jalan.
     Kalau nilai klien menyimpang >30%, nilai server yang dipakai. */
  const kmServer = haversineKm(
    { lat: Number(o.lat_jemput), lng: Number(o.lng_jemput) },
    { lat: Number(o.lat_tujuan), lng: Number(o.lng_tujuan) }
  ) * FAKTOR_JALAN;
  const kmClient = Number(o.jarak_km) || 0;
  const kmPakai = (kmClient > 0 && Math.abs(kmClient - kmServer) / Math.max(kmServer, 0.3) <= 0.30) ? kmClient : Math.round(kmServer * 1000) / 1000;
  const t = tarifServer(o.layanan, kmPakai, o.durasi_jam);
  const tarifAkhir = t.tarif;

  const lk = kunci();
  try {
    const d = new Date();
    const order_id = 'EG-' + Utilities.formatDate(d, TZ, 'yyMMdd') + '-' + String(Math.floor(100 + Math.random() * 900));
    tulisBaru('Orders', {
      order_id: order_id,
      user_id: user.user_id,
      nama_pemesan: o.nama_pemesan || user.nama,
      wa_pemesan: normalisasiWa(o.wa_pemesan || user.no_wa),
      layanan: o.layanan,
      zona: o.zona || '',
      alamat_jemput: o.alamat_jemput || '', lat_jemput: Number(o.lat_jemput) || '', lng_jemput: Number(o.lng_jemput) || '',
      alamat_tujuan: o.alamat_tujuan || '', lat_tujuan: Number(o.lat_tujuan) || '', lng_tujuan: Number(o.lng_tujuan) || '',
      jarak_km: kmPakai, sumber_jarak: kmClient === kmPakai ? 'osrm/client' : 'haversine-server',
      tarif: tarifAkhir,
      talangan_est: Number(o.talangan_est) || 0,
      durasi_jam: o.durasi_jam || '',
      jadwal_jenis: o.jadwal_jenis === 'terjadwal' ? 'terjadwal' : 'sekarang',
      jadwal_waktu: o.jadwal_waktu || '',
      catatan: o.catatan || '',
      status: 'menunggu_pembayaran',
      created_at: sekarang(), updated_at: sekarang()
    });
    return { ok: true, order_id: order_id, tarif_server: tarifAkhir, jarak_server: kmPakai };
  } finally { lk.releaseLock(); }
}

function getOrders(req) {
  const user = sesiValid(req.token);
  const semua = bacaTab('Orders').filter((o) => String(o.user_id) === String(user.user_id));
  semua.sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)));
  return { ok: true, orders: semua.slice(0, 100) };
}

function cancelOrder(req) {
  const user = sesiValid(req.token);
  const lk = kunci();
  try {
    const idx = indeksBaris('Orders', 'order_id', req.order_id);
    if (!idx || String(idx.obj.user_id) !== String(user.user_id)) return { ok: false, error: 'Pesanan tidak ditemukan.' };
    if (['diproses', 'menuju', 'selesai'].indexOf(idx.obj.status) >= 0) return { ok: false, error: 'Pesanan sudah dipegang mitra — chat admin ya.' };
    perbaruiBaris(idx, { status: 'dibatalkan', updated_at: sekarang() });
    return { ok: true };
  } finally { lk.releaseLock(); }
}

function submitReview(req) {
  const user = sesiValid(req.token);
  const lk = kunci();
  try {
    const idx = indeksBaris('Orders', 'order_id', req.order_id);
    if (!idx || String(idx.obj.user_id) !== String(user.user_id)) return { ok: false, error: 'Pesanan tidak ditemukan.' };
    if (idx.obj.status !== 'selesai') return { ok: false, error: 'Ulasan hanya untuk pesanan selesai.' };
    const rating = Math.max(1, Math.min(5, Math.round(Number(req.rating) || 0)));
    if (!rating) return { ok: false, error: 'Rating 1–5 wajib.' };
    perbaruiBaris(idx, { rating: rating, ulasan: String(req.isi || '').slice(0, 500), updated_at: sekarang() });
    tulisBaru('Ulasan_Feedback', {
      id: idAcak('R'), waktu: sekarang(), jenis: 'ulasan', order_id: idx.obj.order_id,
      user_id: user.user_id, nama: user.nama, no_wa: user.no_wa, zona: idx.obj.zona,
      rating: rating, isi: String(req.isi || '').slice(0, 500)
    });
    return { ok: true };
  } finally { lk.releaseLock(); }
}

function submitFeedback(req) {
  tulisBaru('Ulasan_Feedback', {
    id: idAcak('F'), waktu: sekarang(), jenis: 'kritik_saran',
    nama: String(req.nama || '').slice(0, 80), no_wa: String(req.wa || '').slice(0, 20),
    zona: req.zona || '', isi: String(req.isi || '').slice(0, 1000)
  });
  return { ok: true };
}

/* =================== MITRA =================== */
function joinMitra(req) {
  let user = null;
  try { user = sesiValid(req.token); } catch (e) { /* boleh tanpa login */ }
  const nama = String(req.nama || (user ? user.nama : '')).trim();
  const wa = normalisasiWa(req.wa || (user ? user.no_wa : ''));
  if (nama.length < 3 || wa.length < 10) return { ok: false, error: 'Nama & nomor WA wajib.' };
  const lk = kunci();
  try {
    const ada = bacaTab('Mitra').filter(function (m) { return String(m.no_wa) === wa; })[0];
    if (ada) {
      if (ada.status === 'aktif') return { ok: true, status: 'aktif' };
      perbaruiBaris(indeksBaris('Mitra', 'mitra_id', ada.mitra_id), { nama: nama, zona: req.zona || '', jenis_layanan: req.jenis || '', kendaraan: req.kendaraan || '' });
      return { ok: true, status: 'pending' };
    }
    tulisBaru('Mitra', {
      mitra_id: idAcak('M'), user_id: user ? user.user_id : '', nama: nama, no_wa: wa,
      zona: req.zona || '', jenis_layanan: req.jenis || '', kendaraan: req.kendaraan || '',
      status: 'pending', created_at: sekarang()
    });
    return { ok: true, status: 'pending' };
  } finally { lk.releaseLock(); }
}

function mitraAktifDari(user) {
  /* Cache status mitra 60 detik — dihapus otomatis saat admin mengubah status (hapusCacheMitra).
     Mitra dicocokkan lewat no_wa ATAU user_id (pengajuan bisa pakai nomor berbeda dari akun login). */
  const cache = CacheService.getScriptCache();
  const kunciC = 'mitra_' + String(user.user_id || user.no_wa);
  const tersimpan = cache.get(kunciC);
  if (tersimpan === 'TIDAK_ADA') return null;
  if (tersimpan) return JSON.parse(tersimpan);
  const m = bacaTab('Mitra').filter(function (x) {
    const samaWa = String(x.no_wa) === String(user.no_wa);
    const samaId = user.user_id && String(x.user_id || '') === String(user.user_id);
    return samaWa || samaId;
  })[0];
  if (!m || m.status !== 'aktif') { cache.put(kunciC, 'TIDAK_ADA', 60); return null; }
  cache.put(kunciC, JSON.stringify(m), 60);
  return m;
}

function hapusCacheMitra(m) {
  const c = CacheService.getScriptCache();
  [String(m.no_wa || ''), String(m.user_id || '')].forEach(function (k) {
    if (k) { try { c.remove('mitra_' + k); } catch (e) { /* abaikan */ } }
  });
}

function mitraCheck(req) {
  const user = sesiValid(req.token);
  const m = mitraAktifDari(user);
  if (!m) return { ok: true, aktif: false };
  const saldo = hitungSaldo(m.mitra_id);
  return {
    ok: true, aktif: true, mitra_id: m.mitra_id, zona: m.zona, jenis: m.jenis_layanan, nama: m.nama,
    saldo_siap_cair: saldo.siap_cair, siap_cair: saldo.siap_cair,
    talangan_ditagih: saldo.talangan_ditagih, selesai_count: saldo.selesai_count
  };
}

function getMitraOrders(req) {
  const user = sesiValid(req.token);
  const m = mitraAktifDari(user);
  if (!m) return { ok: false, error: 'Mitra belum aktif — tunggu verifikasi admin.' };
  const semua = bacaTab('Orders');
  /* Order "dibayar" dari SEMUA zona tampil (sesuai janji app: titik jemput boleh lintas zona).
     Zona mitra diurutkan duluan, zona lain menyusul dengan badge zona di panel. */
  const tersedia = semua.filter(function (o) { return o.status === 'dibayar'; })
    .sort(function (a, b) {
      const az = String(a.zona) === String(m.zona) ? 0 : 1;
      const bz = String(b.zona) === String(m.zona) ? 0 : 1;
      if (az !== bz) return az - bz;
      return String(a.created_at).localeCompare(String(b.created_at));
    });
  const berjalan = semua.filter(function (o) { return String(o.mitra_id) === String(m.mitra_id) && (o.status === 'diproses' || o.status === 'menuju'); });
  const riwayat = semua.filter(function (o) { return String(o.mitra_id) === String(m.mitra_id) && o.status === 'selesai'; })
    .sort(function (a, b) { return String(b.updated_at).localeCompare(String(a.updated_at)); }).slice(0, 10);
  /* Nomor WA bisa tersimpan sebagai ANGKA di Sheets (float) — paksa teks agar frontend tidak crash. */
  function bersih(o) { o.wa_pemesan = String(o.wa_pemesan || ''); return o; }
  return { ok: true, tersedia: tersedia.map(bersih), berjalan: berjalan.map(bersih), riwayat: riwayat.map(bersih) };
}

function mitraTake(req) {
  const user = sesiValid(req.token);
  const m = mitraAktifDari(user);
  if (!m) return { ok: false, error: 'Mitra belum aktif.' };
  const lk = kunci();
  try {
    const idx = indeksBaris('Orders', 'order_id', req.order_id);
    if (!idx) return { ok: false, error: 'Pesanan tidak ada.' };
    if (idx.obj.status !== 'dibayar') return { ok: false, error: 'Pesanan sudah diambil orang lain / tidak tersedia.' };
    perbaruiBaris(idx, { status: 'diproses', mitra_id: m.mitra_id, mitra_nama: m.nama, updated_at: sekarang() });
    return { ok: true };
  } finally { lk.releaseLock(); }
}

function mitraStatus(req) {
  const user = sesiValid(req.token);
  const m = mitraAktifDari(user);
  if (!m) return { ok: false, error: 'Mitra belum aktif.' };
  const lk = kunci();
  try {
    const idx = indeksBaris('Orders', 'order_id', req.order_id);
    if (!idx || String(idx.obj.mitra_id) !== String(m.mitra_id)) return { ok: false, error: 'Pesanan bukan peganganmu.' };
    const status = String(req.status || '');
    const AALUR = { diproses: ['menuju', 'selesai'], menuju: ['selesai'] };
    if (status !== 'selesai' && status !== 'menuju') return { ok: false, error: 'Status tidak sah.' };
    if (!(AALUR[idx.obj.status] || []).concat(['diproses']).filter(function (s) { return s === status; }).length && idx.obj.status !== 'diproses' && idx.obj.status !== 'menuju') {
      return { ok: false, error: 'Perpindahan status tidak sah.' };
    }
    const upd = { status: status, updated_at: sekarang() };
    if (status === 'selesai') upd.talangan_final = Number(req.talangan) || 0;
    perbaruiBaris(idx, upd);
    return { ok: true };
  } finally { lk.releaseLock(); }
}

function hitungSaldo(mitraId) {
  const orders = bacaTab('Orders').filter(function (o) {
    return String(o.mitra_id) === String(mitraId) && o.status === 'selesai';
  });
  let totalMitra = 0, talangan = 0;
  orders.forEach(function (o) {
    const t = Number(o.tarif) || 0;
    totalMitra += Math.round(t * 0.9);
    talangan += Number(o.talangan_final) || 0;
  });
  const dicair = bacaTab('Pencairan_Saldo').filter(function (p) {
    return String(p.mitra_id) === String(mitraId) && p.status !== 'ditolak';
  });
  let sudah = 0;
  dicair.forEach(function (p) { sudah += Number(p.jumlah) || 0; });
  const siap = Math.max(0, totalMitra + talangan - sudah);
  return { siap_cair: siap, talangan_ditagih: talangan, selesai_count: orders.length };
}

function requestPencairan(req) {
  const user = sesiValid(req.token);
  const m = mitraAktifDari(user);
  if (!m) return { ok: false, error: 'Mitra belum aktif.' };
  const saldo = hitungSaldo(m.mitra_id);
  const jumlah = Math.round(Number(req.jumlah) || saldo.siap_cair);
  if (jumlah <= 0) return { ok: false, error: 'Belum ada saldo untuk dicairkan.' };
  if (jumlah > saldo.siap_cair) return { ok: false, error: 'Melebihi saldo siap cair (' + saldo.siap_cair + ').' };
  const lk = kunci();
  try {
    tulisBaru('Pencairan_Saldo', {
      cair_id: idAcak('C'), mitra_id: m.mitra_id, nama: m.nama, no_wa: m.no_wa,
      jumlah: jumlah, metode: String(req.metode || '').slice(0, 40),
      rekening: String(req.rekening || '').slice(0, 60),
      status: 'diajukan', diajukan_at: sekarang()
    });
    return { ok: true, jumlah: jumlah };
  } finally { lk.releaseLock(); }
}

/* =================== ADMIN =================== */
function adminGetPending(req) {
  butuhPayload(req);
  adminValid(req.admin_token);
  return {
    ok: true,
    user_pending: bacaTab('Users').filter(function (u) { return u.status_akun === 'pending_verify'; })
      .map(function (u) { return { user_id: u.user_id, nama: u.nama, wa: u.no_wa, verify_code: u.verify_code }; }),
    mitra_pending: bacaTab('Mitra').filter(function (m) { return m.status === 'pending'; }),
    order_menunggu_bayar: bacaTab('Orders').filter(function (o) { return o.status === 'menunggu_pembayaran'; }).slice(-20),
    pencairan: bacaTab('Pencairan_Saldo').filter(function (p) { return p.status === 'diajukan'; }),
    feedback: bacaTab('Ulasan_Feedback').sort(function (a, b) { return String(b.waktu).localeCompare(String(a.waktu)); }).slice(0, 10)
  };
}

function adminVerifyUser(req) {
  butuhPayload(req);
  adminValid(req.admin_token);
  const lk = kunci();
  try {
    const idx = indeksBaris('Users', 'user_id', req.user_id);
    if (!idx) return { ok: false, error: 'User tidak ada.' };
    perbaruiBaris(idx, { status_akun: 'verified', verify_code: '' });
    return { ok: true };
  } finally { lk.releaseLock(); }
}

function adminSetMitra(req) {
  butuhPayload(req);
  adminValid(req.admin_token);
  const lk = kunci();
  try {
    const idx = indeksBaris('Mitra', 'mitra_id', req.mitra_id);
    if (!idx) return { ok: false, error: 'Mitra tidak ada.' };
    perbaruiBaris(idx, { status: String(req.status || 'aktif'), catatan_admin: req.catatan || '' });
    hapusCacheMitra(idx.obj); // hapus cache di kedua kunci (no_wa & user_id)
    return { ok: true };
  } finally { lk.releaseLock(); }
}

function adminPayVerify(req) {
  butuhPayload(req);
  adminValid(req.admin_token);
  const lk = kunci();
  try {
    const idx = indeksBaris('Orders', 'order_id', req.order_id);
    if (!idx) return { ok: false, error: 'Order tidak ada.' };
    if (idx.obj.status !== 'menunggu_pembayaran') return { ok: false, error: 'Status bukan menunggu_pembayaran.' };
    perbaruiBaris(idx, { status: 'dibayar', updated_at: sekarang() });
    return { ok: true };
  } finally { lk.releaseLock(); }
}

function adminOrderStatus(req) {
  butuhPayload(req);
  adminValid(req.admin_token);
  const lk = kunci();
  try {
    const idx = indeksBaris('Orders', 'order_id', req.order_id);
    if (!idx) return { ok: false, error: 'Order tidak ada.' };
    perbaruiBaris(idx, { status: String(req.status), updated_at: sekarang() });
    return { ok: true };
  } finally { lk.releaseLock(); }
}

function adminPencairan(req) {
  butuhPayload(req);
  adminValid(req.admin_token);
  const lk = kunci();
  try {
    const idx = indeksBaris('Pencairan_Saldo', 'cair_id', req.cair_id);
    if (!idx) return { ok: false, error: 'Pencairan tidak ada.' };
    perbaruiBaris(idx, { status: String(req.status || 'selesai'), diproses_at: sekarang(), catatan: req.catatan || '' });
    return { ok: true };
  } finally { lk.releaseLock(); }
}

function adminGetFeedback(req) {
  butuhPayload(req);
  adminValid(req.admin_token);
  return { ok: true, feedback: bacaTab('Ulasan_Feedback').sort(function (a, b) { return String(b.waktu).localeCompare(String(a.waktu)); }).slice(0, 50) };
}

/** Uji cepat dari editor: ambil semua data pending pakai ADMIN_TOKEN dari ScriptProperties.
 *  Pilih TEST_admin di dropdown lalu ▶ Jalankan — hasil tampil di Log eksekusi.
 *  (Read-only: tidak mengubah data apa pun.) */
function TEST_admin() {
  const token = prop('ADMIN_TOKEN');
  if (!token) throw new Error('ADMIN_TOKEN belum diatur di Script Properties (Project Settings).');
  const res = adminGetPending({ admin_token: token });
  Logger.log('=== TEST_admin ===\n' + JSON.stringify(res, null, 2));
  return res;
}

/** Uji koneksi config (cache + 3 spreadsheet). Aman dijalankan kapan saja. */
function TEST_config() {
  const res = getConfig();
  Logger.log('=== TEST_config ===\n' + JSON.stringify(res, null, 2));
  return res;
}

/* =================== SETUP SEKALI JALAN =================== */
/** Jalankan SEKALI dari editor: membuat semua tab + header + contoh konfigurasi. */
function setupSheets() {
  Object.keys(HEADER).forEach(function (namaTab) {
    const sh = tabOf(kelompokTab(namaTab), namaTab);
    if (sh.getLastRow() === 0) {
      sh.getRange(1, 1, 1, HEADER[namaTab].length).setValues([HEADER[namaTab]]).setFontWeight('bold');
      sh.setFrozenRows(1);
    }
  });

  const master = ssFor('master');
  if (master.getSheetByName('Config_Zona').getLastRow() <= 1) {
    master.getSheetByName('Config_Zona').getRange(2, 1, 3, 8).setValues([
      ['pwr_bayan', 'Purworejo — Bayan', 'Pogung Juru Tengah, Kec. Bayan & sekitarnya', -7.77073, 109.92421, '07.00–21.00 WIB', 1, 1],
      ['bgr_ipb', 'Bogor — IPB Dramaga', 'Asrama PPKU, kampus, Bara, Cangkurawok, Bubulak', -6.55546, 106.73229, '07.00–22.00 WIB', 1, 2],
      ['bgr_kota', 'Bogor — Kota', 'Stasiun Bogor, Tugu Kujang, Suryakencana', -6.59408, 106.79082, '07.00–22.00 WIB', 1, 3]
    ]);
  }
  if (master.getSheetByName('Config_Tarif').getLastRow() <= 1) {
    master.getSheetByName('Config_Tarif').getRange(2, 1, 4, 10).setValues([
      ['ride', 'Gandeng (Ojek Motor)', 2, 6000, 1600, '', '', 10, 90, 'Dasar 0–2 km; tanpa pembulatan km'],
      ['food', 'Tumbas (Makanan & Jajan)', 2, 5000, 1600, '', '', 10, 90, 'Talangan terpisah sesuai nota'],
      ['send', 'Anter (Barang, Print & Titip)', 2, 5000, 1600, '', '', 10, 90, 'Talangan terpisah sesuai nota'],
      ['labor', 'Gawei (Jasa Tenaga)', '', '', '', 30000, 1, 10, 90, 'Rp30.000/jam, min 1 jam']
    ]);
  }
  if (master.getSheetByName('Kontak_Bantuan').getLastRow() <= 1) {
    master.getSheetByName('Kontak_Bantuan').getRange(2, 1, 1, 6).setValues([
      [prop('ADMIN_WA'), '', '', '', '', 'Isi instagram/situs/qris_url sesuai kebutuhan']
    ]);
  }
  CacheService.getScriptCache().remove(CACHE_KEY);
  Logger.log('setupSheets selesai. Header + contoh config siap.');
}


