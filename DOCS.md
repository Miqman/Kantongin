# Dokumentasi Fitur — Uangmu (Dompetku)

Ringkasan lengkap kemampuan aplikasi pencatatan keuangan pribadi berbasis SvelteKit (`frontend-sveltekit`).

---

## 1. Mode Penyimpanan & Sinkronisasi

Aplikasi mendukung dua mode kerja yang dikelola melalui `src/lib/stores/app.svelte.ts`:

- **Mode Tamu (Lokal / Tanpa Login):**
  - Data transaksi, kategori, dan budget disimpan langsung di browser menggunakan IndexedDB (`KantonginDB`) melalui `src/lib/db/dexie.ts`.
  - Kategori bawaan otomatis di-seed saat pertama kali digunakan.
- **Mode Akun (Cloud Sync):**
  - Saat pengguna masuk, operasi baca/tulis diarahkan ke API internal SvelteKit (BFF) menuju Supabase.
  - Mutasi transaksi menggunakan *optimistic update* (UI diperbarui seketika dan di-*rollback* bila permintaan server gagal).
- **Migrasi Otomatis Tamu ke Cloud:**
  - Saat pengguna masuk atau mendaftar ketika masih memiliki data lokal di IndexedDB, `migrateGuestToCloud()` (`src/lib/sync.ts`) memindahkan transaksi (via `POST /api/transactions/batch`, maks 50 transaksi per permintaan), kategori kustom, dan budget ke akun Supabase, lalu membersihkan database lokal.
  - Pada dasbor tersedia banner pengingat `GuestMigrationBanner` (`src/lib/components/common/GuestMigrationBanner.svelte`) ketika pengguna tamu memiliki transaksi lokal.

---

## 2. Dasbor & Ringkasan Keuangan (`/`)

Didefinisikan di `src/routes/+page.svelte`:

- **Saldo & Pertumbuhan Siklus (`HeroSection`):**
  - Menampilkan total saldo siklus berjalan berdasarkan tanggal gajian (`paydayDate`), atau dapat diubah ke tampilan saldo **Semua waktu**.
  - Menampilkan persentase pertumbuhan saldo dibandingkan siklus/bulan sebelumnya.
- **Kartu Ringkasan Cepat:**
  - Total pengeluaran **Hari ini**.
  - Total pengeluaran **Siklus/Bulan ini**.
  - **Sisa budget** bulanan (berubah ke tampilan peringatan jika pengeluaran melebihi batas budget).
- **Grafik Tren 7 Hari (`SpendingChart`):**
  - Grafik batang perbandingan pengeluaran dan pemasukan selama 7 hari terakhir lengkap dengan tooltip nominal harian saat disentuh atau di-hover.
- **Transaksi Terakhir (`RecentTransactions`):**
  - Menampilkan 5 transaksi terbaru dengan aksi cepat **Edit** dan **Hapus**, serta tautan ke halaman riwayat lengkap.

---

## 3. Pencatatan & Pengeditan Transaksi (`/tambah`)

Didefinisikan di `src/routes/tambah/+page.svelte`:

- **Tambah & Edit Transaksi:**
  - Pemilih tipe **Pengeluaran** atau **Pemasukan**.
  - Input nominal dengan pemisah ribuan format Indonesia (`id-ID`).
  - Pemilihan kategori berbasis grid ikon & warna.
  - Pemilih tanggal melalui `DatePickerModal`.
  - Catatan opsional (validasi API maksimal 255 karakter) dilengkapi chip saran cepat (`Makan Siang`, `Gojek`, `Coffee Break`, `Belanja Bulanan`).
  - Mode edit transaksi melalui query `?edit=<id>`.
- **Input Suara AI (`VoiceInputButton` — khusus pengguna login):**
  - Merekam ucapan dalam bahasa Indonesia (`id-ID`) menggunakan `SpeechRecognition` browser (tersedia fallback input teks manual jika browser tidak mendukung).
  - Mengekstrak nominal, tipe transaksi, catatan, tanggal, dan petunjuk kategori melalui `POST /api/ai/parse-voice` (batas 20 permintaan/menit per pengguna/IP, transkrip maks 1.000 karakter).
- **Scan Foto Struk AI (`PhotoInputButton` — khusus pengguna login):**
  - Mendukung pengambilan foto langsung dari kamera maupun unggah gambar dari galeri.
  - Mengompresi gambar di sisi browser (dimensi maks `1024px`) sebelum dikirim ke `POST /api/ai/parse-photo` (batas 10 permintaan/menit per pengguna/IP, mendukung JPEG/PNG/WebP/HEIC, ukuran base64 maks 2 MB).
- **Modal Konfirmasi AI (`AITransactionModal`):**
  - Mencocokkan `category_hint` hasil AI ke daftar kategori pengguna secara bertingkat (exact match, substring, kecocokan kata, dan kata kunci semantik).
  - Menyediakan dua aksi: **Simpan Langsung** atau **Edit di Form**.
- **Multi-Provider AI Server (`src/lib/server/ai/index.ts`):**
  - Mendukung pergantian provider melalui variabel lingkungan `AI_PROVIDER` (`nineRouter` sebagai default, `claude`, `deepSeek`, `openAI`) serta endpoint cek kesehatan `GET /api/ai/health`.

---

## 4. Riwayat, Pencarian & Filter (`/riwayat`)

Didefinisikan di `src/routes/riwayat/+page.svelte` dan `src/lib/stores/filters.svelte.ts`:

- **Pengelompokan Harian:** Transaksi dikelompokkan berdasarkan tanggal beserta total pengeluaran per hari.
- **Pencarian Bebas:** Mencari berdasarkan isi catatan maupun nama kategori (dengan debounce `300 ms`).
- **Filter Multi-Kriteria:**
  - Tipe transaksi: **Semua**, **Keluar** (pengeluaran), atau **Masuk** (pemasukan).
  - Kategori tertentu (`CategoryFilterPicker`).
  - Rentang waktu (`DateFilterPicker`): mode **Bulan**, **Tahun**, atau **Rentang Tanggal** (*range*).
- **Aksi & Pagination:** Mendukung edit dan hapus langsung pada item transaksi; pada mode akun, `GET /api/transactions` memuat 50 transaksi per halaman menggunakan cursor pagination.

---

## 5. Manajemen Kategori (`/kategori` & `/profil/categories`)

- **Kategori Bawaan (6 Kategori):** *Makan & Minum*, *Transportasi*, *Belanja*, *Tagihan*, *Hiburan*, dan *Gaji*.
- **Kategori Kustom:**
  - Menambah kategori baru dengan nama, ikon preset (Material Symbols), dan warna preset di `/kategori` maupun `/profil/categories`.
  - Mengubah (*edit*) kategori kustom tersedia di `/profil/categories`.
  - Menghapus kategori kustom tersedia di kedua halaman; kategori bawaan dilindungi agar tidak dapat diubah atau dihapus (`src/routes/api/categories/[id]/+server.ts`).

---

## 6. Anggaran (Budget) & Siklus Gajian (`/profil`)

- **Budget Bulanan (`BudgetCard`):**
  - Mengatur, mengubah, atau menghapus batas pengeluaran bulanan (tersedia tombol pilihan cepat `500rb`, `1jt`, `2jt`, `3jt`, `5jt`).
  - Sisa budget otomatis dihitung dan ditampilkan di dasbor.
- **Siklus Gajian (`PaydaySetting` & `src/lib/cycle.ts`):**
  - Mengatur tanggal *cut-off* awal pembukuan bulanan (tanggal `1–31`, default `27`) beserta pratinjau rentang siklus berjalan.
  - Perhitungan saldo siklus, pengeluaran siklus, dan pertumbuhan di dasbor mengikuti rentang siklus gajian tersebut.

---

## 7. Ekspor Data & Integrasi Google Sheets (`/profil`)

- **Ekspor CSV & PDF:**
  - Pilihan rentang ekspor: **Semua Waktu**, **Bulan Ini**, **Bulan Lalu**, **30 Hari**, atau **Kustom** (tanggal mulai & selesai).
  - Menghasilkan file `.csv` (`uangmu-transaksi-...csv`) atau laporan tabel `.pdf` (`dompetku-transaksi-...pdf` via `jspdf` dan `jspdf-autotable`) berisi ringkasan total pemasukan, total pengeluaran, dan rincian transaksi.
  - Berjalan di mode tamu maupun mode akun (pengambilan server hingga 10.000 transaksi).
- **Integrasi Google Sheets (`GoogleSheetsCard` — khusus pengguna login):**
  - Menghubungkan akun Google via OAuth (`/api/integrations/google-sheets/connect` & `callback`).
  - Membuat spreadsheet `Uangmu - Keuangan (<email>)` yang berisi ringkasan rumus pemasukan, pengeluaran, saldo, serta daftar transaksi (`src/lib/server/google/sheets.ts`).
  - Mendukung sinkronisasi manual melalui tombol **Sync Sekarang** (`POST /api/integrations/google-sheets/sync`), membuka spreadsheet langsung, dan memutus koneksi (`DELETE /api/integrations/google-sheets`).

---

## 8. Autentikasi, Profil & Tema

- **Autentikasi (`/login`, `/register`, `/forgot-password`, `/update-password`):**
  - Masuk dan daftar menggunakan email & kata sandi.
  - Masuk menggunakan akun Google (`/api/auth/google`).
  - Fitur lupa kata sandi dan pembaruan kata sandi.
- **Edit Profil (`EditProfileModal`):**
  - Mengubah nama tampilan (maks 50 karakter) melalui `PATCH /api/profile`.
  - Mengunggah foto profil (file gambar maks 5 MB, dikompresi/crop di browser menjadi WebP `256x256` lalu diunggah ke bucket `avatars` via `POST /api/profile/avatar`) serta *lightbox* pratinjau foto.
- **13 Pilihan Tema (`src/lib/stores/theme.svelte.ts`):**
  - *Slate Dark*, *Slate Light*, *Emerald Night*, *Rose Dusk*, *Violet Void*, *Amber Day*, *Ocean Deep*, *Forest*, *Sunset Glow*, *Arctic Frost*, *Lavender Mist*, *Cherry Blossom*, dan *Pink Leopard*.

---

## 9. Landing Page & Keamanan

- **Landing Page (`/landing`):** Halaman pengenalan fitur produk dan FAQ aplikasi (`src/routes/landing/+page.svelte`).
- **Keamanan HTTP & Rate Limiting:**
  - `src/hooks.server.ts` menyematkan header `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin`, dan `Permissions-Policy: camera=(), microphone=(self), geolocation=()`.
  - Rate limiting diterapkan pada endpoint AI (`/api/ai/parse-voice`, `/api/ai/parse-photo`) dan batch insert (`/api/transactions/batch`).
