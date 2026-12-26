# Panduan Setup — EduClev Go

Aplikasi PWA zero-cost: frontend statis (GitHub Pages / Vercel) + backend Google Apps Script yang menyambung ke **3 spreadsheet terpisah**.

```
educlev-go/
├── index.html      ← aplikasi lengkap (HTML+CSS+JS satu file, selain peta/ikon)
├── manifest.json   ← metadata PWA
├── sw.js           ← service worker (offline shell)
├── icons/          ← ikon hasil olahan logo EduClev
└── Code.gs         ← backend Google Apps Script (siap tempel)
```

---

## 1. Siapkan 3 Google Sheets

Buat **3 file spreadsheet terpisah** di Google Drive. Simpan ID-nya (bagian URL antara `/d/` dan `/edit`).

| File | Tab (sheet) di dalamnya |
| --- | --- |
| **DB_Master_Config** | `Config_Zona`, `Config_Tarif`, `Titik_Populer`, `Promo_EduClev`, `Kontak_Bantuan` |
| **DB_Users_Mitra** | `Users`, `Mitra` |
| **DB_Transaksi** | `Orders`, `Pencairan_Saldo`, `Ulasan_Feedback` |

Nama tab harus persis. Headernya boleh dibuat otomatis: setelah `Code.gs` terpasang (langkah 2), jalankan fungsi `setupSheets()` sekali dari editor — semua tab + header + contoh konfigurasi zona & tarif dibuat otomatis.

Struktur kolom (referensi):

- **Config_Zona**: `zona_id, nama, wilayah, pusat_lat, pusat_lng, jam_operasional, status_aktif, urutan`
  zona_id: `pwr_bayan` (default), `bgr_ipb`, `bgr_kota`
- **Config_Tarif**: `layanan_id, nama_layanan, dasar_km, dasar_tarif, per_km, tarif_per_jam, min_jam, admin_persen, mitra_persen, keterangan`
- **Titik_Populer**: `zona_id, nama, lat, lng, jenis, urutan` → muncul sebagai rute populer di Beranda
- **Promo_EduClev**: `judul, deskripsi, tautan_ig, tautan_wa, tautan_situs, qris_url, status`
- **Kontak_Bantuan**: `admin_wa, instagram, situs, jam_layanan, qris_url, keterangan`
- **Users**: `user_id, nama, no_wa, pin_hash, verify_code, verify_exp, status_akun, session_token, token_exp, zona_default, created_at, last_login`
- **Mitra**: `mitra_id, user_id, nama, no_wa, zona, jenis_layanan, kendaraan, status, rating, created_at, catatan_admin`
- **Orders**: `order_id, user_id, nama_pemesan, wa_pemesan, layanan, zona, alamat_jemput, lat_jemput, lng_jemput, alamat_tujuan, lat_tujuan, lng_tujuan, jarak_km, sumber_jarak, tarif, talangan_est, talangan_final, durasi_jam, jadwal_jenis, jadwal_waktu, catatan, status, mitra_id, mitra_nama, rating, ulasan, created_at, updated_at`
- **Pencairan_Saldo**: `cair_id, mitra_id, nama, no_wa, jumlah, metode, rekening, status, diajukan_at, diproses_at, catatan`
- **Ulasan_Feedback**: `id, waktu, jenis, order_id, user_id, nama, no_wa, zona, rating, isi`

## 2. Pasang backend Google Apps Script

1. Buka `script.google.com` → **New project** → tempel seluruh isi `Code.gs`.
2. **Project Settings (⚙) → Script properties → Add**, isi:

| Key | Value |
| --- | --- |
| `DB_MASTER_ID` | ID spreadsheet DB_Master_Config |
| `DB_USERS_ID` | ID spreadsheet DB_Users_Mitra |
| `DB_TXN_ID` | ID spreadsheet DB_Transaksi |
| `ADMIN_TOKEN` | kata sandi rahasia Panel Admin (sekali diisi di HP admin, tersimpan otomatis) |
| `ADMIN_WA` | nomor WA admin, format `62…` |
| `SALT` | kata acak untuk hashing PIN (boleh apa saja, jangan kosong) |

3. Jalankan fungsi `setupSheets` sekali (editor → pilih fungsi → **Run**). Beri izin akses saat diminta.
4. **Deploy → New deployment → Web app**:
   - Execute as: **Me**
   - Who has access: **Anyone**
5. Salin URL `https://script.google.com/macros/s/…/exec`.

## 3. Sambungkan aplikasi ke backend

Layar *Pengaturan aplikasi* **disembunyikan dari pengguna biasa**. Cara membukanya (khusus kamu sebagai pemilik):

1. Buka aplikasi dengan `#pengaturan` di akhir URL, **atau**
2. Di tab **Akun**, ketuk judul **Akun** (saat belum login) atau tulisan versi `EduClev Go v…` di bawah (saat sudah login) **5x cepat**.

Tempel URL Web App di kolom *URL backend*, isi nomor WA admin & Instagram → **Simpan**. Nilai ini tersimpan di `localStorage` per perangkat.

> Alternatif: isi langsung `APP_CONFIG.gasUrl`, `APP_CONFIG.adminWa`, `APP_CONFIG.instagram`, `APP_CONFIG.qrisImageUrl` di `index.html` (cari `APP_CONFIG`) sebelum di-deploy, supaya semua pengguna otomatis tersambung.

### QRIS pembayaran (sudah tertanam — tanpa link)

Gambar QRIS admin **sudah tertanam langsung di paket** sebagai file `qris.jpg` (sejajar `index.html`), dan `APP_CONFIG.qrisImageUrl` sudah diatur ke `'./qris.jpg'`. Yang perlu dilakukan hanya satu: **upload `qris.jpg` bareng file lain saat deploy**. Kalau file `qris.jpg` tidak ditemukan, aplikasi otomatis memakai salinan Drive sebagai cadangan, jadi QRIS tetap tampil.

Ganti QRIS nanti: timpa file `qris.jpg` dengan gambar baru (nama sama), atau isi `APP_CONFIG.qrisImageUrl` dengan salah satu bentuk berikut:

1. **Link Drive biasa** — `https://drive.google.com/file/d/ID_FILE/view?…` → otomatis dikonversi ke format gambar. **Syarat:** file dibagikan *Anyone with the link* (Viewer) di Google Drive, kalau tidak gambar ditolak.
2. **Link gambar langsung** — URL yang berujung `.png` / `.jpg`, misal dari imgbb, postimages, atau raw GitHub.

QRIS tampil di dua tempat: langkah **ringkasan wizard** (sebelum pesanan dikirim) dan **modal pembayaran** di detail pesanan.

## 4. Deploy frontend (zero-cost)

**GitHub Pages**
1. Buat repo, upload seluruh isi folder ini (termasuk `icons/` dan `qris.jpg`).
2. **Settings → Pages → Branch: main / root → Save.**
3. Buka `https://<username>.github.io/<repo>/`.

**Vercel**
1. Import repo di vercel.com → framework preset **Other** (tanpa build).
2. Deploy. Vercel otomatis memberi HTTPS (wajib untuk PWA + GPS + SW).

## 5. Alur harian admin

**Panel Admin tidak tertanam di akun pengguna/mitra.** Ia hanya muncul di **akun yang mendaftar dengan nomor WA admin** (sama dengan `ADMIN_WA` / nomor di `Kontak_Bantuan`). Caranya:

1. Daftar akun di aplikasi pakai nomor WA admin (mis. 6287830448269) + PIN.
2. Masuk tab **Akun** → bagian **Panel Admin (khusus akun admin)** muncul otomatis → **Buka Panel Admin**.
3. Masukkan `ADMIN_TOKEN` sekali — tersimpan di HP, berikutnya panel langsung terbuka. (Kode verifikasi akun admin sendiri juga tampil di panel, jadi bisa diverifikasi mandiri lewat tombol **Verif**.)

Rutinitas harian:

1. **Verifikasi user**: daftar *Verifikasi user* menampilkan kode 6 digit → kirim kode via WA → user masukkan → status *verified*. (Admin juga bisa menandai langsung lewat tombol **Verif**.)
2. **Verifikasi QRIS**: order masuk list *Menunggu pembayaran* → user bayar & kirim bukti WA → centang **QRIS ✓** → status jadi *Dibayar*. Di HP user, status pesanan ter-refresh otomatis saat aplikasi dibuka / tab Aktivitas ditampilkan.
3. **Aktivasi mitra**: cek pengajuan di *Mitra menunggu aktivasi* → cek motor/alat & kelakuan → **Aktifkan**. Di HP mitra, statusnya berubah menjadi AKTIF otomatis (maks. ~1 menit setelah persetujuan) dan tombol **Buka Panel Mitra** langsung muncul di tab Akun.
4. **Pencairan saldo**: mitra mengajukan dari Panel Mitra → admin transfer → tombol **Selesai** di daftar *Pencairan diajukan*.

## 6. Pasang di HP pengguna

- **Android (Chrome)**: tombol **Pasang** di Beranda (muncul otomatis via `beforeinstallprompt`).
- **iOS (Safari)**: ikon **Bagikan → Tambahkan ke Layar Utama** (panduan tampil di aplikasi).

## 7. Catatan penting

- **Koordinat**: titik zona & populer diambil dari OSM/Wikipedia. Dua titik masih estimasi dan bisa dikoreksi lewat sheet tanpa menyentuh kode: *Pasar Bayan* (estimasi pusat Desa Bayan) dan *Bara* (dipakai cluster Gang Bara, Babakan Raya). Ubah baris di `Titik_Populer` / `Config_Zona`, tunggu ≤5 menit (cache 300 detik) atau jalankan ulang `setupSheets`-style refresh.
- **Tarif di server**: `createOrder` selalu menghitung ulang (Haversine × 1,35); bila jarak klien menyimpang >30%, nilai server yang dipakai. Rumus final tetap: ride `6000 + 1600×(d−2)`, food/send `5000 + 1600×(d−2)` (d>2 km, tanpa pembulatan km), labor `30000×jam (min 1)`.
- **CORS**: `fetch` dari aplikasi memakai `Content-Type: text/plain` sesuai kebiasaan GAS agar tidak masuk preflight.
- **Keamanan**: PIN di-hash SHA-256 + SALT; endpoint admin hanya jalan bila `admin_token` sama dengan `ADMIN_TOKEN`; sesi memakai token acak 30 hari. Jangan bagikan `ADMIN_TOKEN` ke siapa pun.
- **Layanan**: nama unik per layanan — **Gandeng** (ojek), **Tumbas** (makanan/jajan), **Anter** (barang/print/titip), **Gawei** (jasa tenaga).
