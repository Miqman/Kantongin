# Dokumentasi Fitur — Uangmu (Dompetku)

Ringkasan lengkap kemampuan aplikasi pencatatan keuangan pribadi berbasis SvelteKit (`frontend-sveltekit`).

---

## 1. Mode Penyimpanan & Sinkronisasi Idempoten

Aplikasi mendukung dua mode kerja yang dikelola melalui `src/lib/stores/app.svelte.ts`:

- **Mode Tamu (Lokal / Tanpa Login):**
  - Data transaksi, dompet, kategori, budget, dan jadwal transaksi berulang disimpan langsung di browser menggunakan IndexedDB (`KantonginDB` versi 5) melalui `src/lib/db/dexie.ts`.
  - Kategori bawaan (6 kategori) dan dompet default (`Dompet Utama`) otomatis dibuat saat pertama kali digunakan.
- **Mode Akun (Cloud Sync — Pure BFF):**
  - Saat pengguna masuk, seluruh operasi baca/tulis diarahkan ke API internal SvelteKit (BFF) menuju Supabase (tanpa Supabase SDK di kode browser).
  - Mutasi transaksi menggunakan *optimistic update* (UI diperbarui seketika dan di-*rollback* bila permintaan gagal).
- **Migrasi Otomatis Tamu ke Cloud (Anti Data Dobel):**
  - Saat pengguna masuk atau mendaftar ketika masih memiliki data lokal di IndexedDB, `migrateGuestToCloud()` (`src/lib/sync.ts` & `src/lib/sync-helpers.ts`) menjalankan migrasi secara berurutan dan idempoten:
    1. Dilindungi *in-flight guard* dan `navigator.locks` lintas tab agar login di dua tab bersamaan tidak berjalan paralel.
    2. Setiap transaksi memiliki `client_id` (UUID) dan dikirim per *chunk* maksimal **50 item** via `POST /api/transactions/batch` (upsert `onConflict: 'user_id,client_id', ignoreDuplicates: true`, rate limit 20 req/menit).
    3. Dompet, kategori kustom, budget, dan jadwal berulang dideduplikasi terhadap data server sebelum dibuat.
    4. Database lokal IndexedDB hanya dibersihkan setelah seluruh langkah berhasil.
  - Di dasbor tersedia banner pengingat `GuestMigrationBanner` saat pengguna tamu memiliki transaksi lokal.

---

## 2. Multi-Dompet (`wallets`) & Transfer

- **Kelola Dompet (`/profil/wallets` & API `/api/wallets`):**
  - Mendukung banyak dompet dengan jenis **Tunai (`cash`)**, **Bank (`bank`)**, dan **E-Wallet (`ewallet`)**, masing-masing memiliki nama, saldo awal (`initial_balance`), dan saldo berjalan (dihitung dari view `public.wallet_balances` di mode akun atau `computeWalletBalances` di mode tamu).
  - Pengguna baru (termasuk login Google OAuth) otomatis mendapatkan `'Dompet Utama'` secara *lazy-create*.
  - Dompet yang sudah memiliki transaksi akan **diarsipkan** alih-alih dihapus agar riwayat tetap utuh, dan minimal 1 dompet aktif selalu dipertahankan.
- **Transfer Antar Dompet:**
  - Tersedia di `/tambah` (tab **Transfer**) ketika pengguna memiliki minimal 2 dompet aktif, dengan dompet asal dan tujuan yang berbeda.
  - Mendukung input opsional **Biaya Admin** yang otomatis dicatat sebagai transaksi `expense` terpisah pada dompet asal.
  - Transaksi bertipe `transfer` **tidak dihitung** sebagai pemasukan/pengeluaran pada ringkasan dasbor, budget, tren 7 hari, analisis, ekspor CSV/PDF, maupun sinkronisasi Google Sheets.

---

## 3. Dasbor & Ringkasan Keuangan (`/`)

Didefinisikan di `src/routes/+page.svelte`:

- **Saldo & Pertumbuhan Siklus (`HeroSection`):**
  - Menampilkan saldo siklus berjalan berdasarkan tanggal gajian (`paydayDate`), tombol toggle ke total **Semua dompet**, serta persentase pertumbuhan dibanding siklus sebelumnya.
  - Menampilkan kartu pengeluaran **Hari ini**, pengeluaran **Siklus/Bulan ini**, dan **Sisa budget** bulanan.
- **Pengingat Transaksi Berulang (`RecurringDueCard`):**
  - Menampilkan jadwal transaksi berulang aktif yang jatuh tempo sesuai tanggal lokal perangkat dengan tombol **Catat** dan **Lewati**.
- **Widget Budget Kategori (`CategoryBudgetCard`):**
  - Menampilkan **3 pos kategori yang paling mendekati / melewati batas** pada siklus berjalan dengan progress bar berkode warna.
- **Grafik Tren 7 Hari (`SpendingChart`):**
  - Grafik batang perbandingan pengeluaran dan pemasukan selama 7 hari terakhir (tidak termasuk `transfer`) lengkap dengan tooltip nominal harian.
- **Transaksi Terakhir (`RecentTransactions`):**
  - Menampilkan 5 transaksi terbaru (termasuk badge `Dompet A → Dompet B` untuk transfer) dengan aksi cepat **Edit** dan **Hapus**.

---

## 4. Pencatatan & Pengeditan Transaksi (`/tambah`)

Didefinisikan di `src/routes/tambah/+page.svelte`:

- **Tambah & Edit Transaksi:**
  - Pemilih tipe **Keluar** (`expense`), **Masuk** (`income`), dan **Transfer** (`transfer`), dengan nominal selalu tersimpan positif (`amount > 0`).
  - Pemilih dompet (atau dompet asal & tujuan + biaya admin opsional untuk transfer), grid kategori (disembunyikan untuk transfer), pemilih tanggal (`DatePickerModal`), serta catatan opsional (maks 255 karakter) dengan chip saran cepat.
  - Mode edit transaksi melalui query `?edit=<id>`.
- **Input Suara Hybrid (`VoiceInputButton` + `src/lib/voice-parser.ts` — tersedia untuk Mode Tamu & Akun):**
  - Merekam ucapan dalam bahasa Indonesia (`id-ID`) lewat `SpeechRecognition` (dengan fallback input teks manual).
  - **Jalur utama (Lokal / Non-AI):** `parseVoiceLocally()` mengekstrak nominal (`25rb`, `5,5 juta`, `350.000`, `1 juta 500 ribu`, hingga angka terbilang seperti `seratus lima puluh ribu`), tanggal relatif/eksplisit (`kemarin`, `2 hari lalu`, `tanggal 5`), tipe (`income`/`expense`), dan catatan secara instan di browser tanpa kuota AI dan tetap jalan saat offline / Mode Tamu.
  - **Fallback AI (khusus pengguna login):** Hanya memanggil `POST /api/ai/parse-voice` (20 req/menit) bila kalimat rumit (multi-item, patungan/aritmetika, atau nominal tidak jelas).
- **Scan Foto Struk AI (`PhotoInputButton` — khusus pengguna login):**
  - Mendukung kamera langsung atau galeri, kompresi gambar di browser (maks dimensi `1024px`), dan ekstraksi via `POST /api/ai/parse-photo` (10 req/menit, JPEG/PNG/WebP/HEIC, base64 maks 2 MB).
- **Konfirmasi & Multi-Provider AI (`AITransactionModal` & `src/lib/server/ai/index.ts`):**
  - Mencocokkan kategori otomatis, memungkinkan pemilihan dompet tujuan pencatatan, serta memilih **Simpan Langsung** atau **Edit di Form**.
  - Mendukung pergantian provider melalui `AI_PROVIDER` (`nineRouter`, `claude`, `deepSeek`, `openAI`) dan pengecekan status via `GET /api/ai/health`.

---

## 5. Transaksi Berulang (`/profil/recurring` & `/api/recurring`)

Didefinisikan di `src/lib/recurring.ts`, `src/routes/profil/recurring/+page.svelte`, dan `src/routes/api/recurring/`:

- **Jadwal Bulanan dengan Konfirmasi Manual (Tanpa Cron):**
  - Pengguna dapat menambah, mengubah, menjeda/mengaktifkan kembali, dan menghapus jadwal bulanan (`income` atau `expense`) dengan pilihan dompet, kategori, nominal, catatan, dan tanggal jatuh tempo (`1–31`).
  - Tanggal **29–31** otomatis menyesuaikan hari terakhir bulan pendek (termasuk tahun kabisat), lalu kembali ke tanggal asli pada bulan berikutnya.
  - Perhitungan "hari ini" mengikuti zona waktu lokal pengguna (bukan UTC server).
  - Jadwal yang terlewat beberapa bulan muncul satu per periode; tombol **Catat** maupun **Lewati** memajukan `next_date` satu bulan.
  - Perlindungan anti klik ganda di sisi UI (*in-flight guard*), API (`expected_next_date` & update kondisional), serta database (`UNIQUE (recurring_id, recurring_date)` di Supabase dan indeks komposit di Dexie).
  - Didukung penuh di mode tamu dan ikut dimigrasikan saat masuk/mendaftar.

---

## 6. Riwayat, Pencarian & Filter (`/riwayat`)

Didefinisikan di `src/routes/riwayat/+page.svelte` dan `src/lib/stores/filters.svelte.ts`:

- **Pengelompokan Harian:** Transaksi dikelompokkan per tanggal beserta total pengeluaran harian (tidak menghitung `transfer`).
- **Pencarian & Filter Multi-Kriteria:**
  - Pencarian catatan & nama kategori (debounce `300 ms`).
  - Filter tipe: **Semua**, **Keluar**, **Masuk**, dan **Transfer**.
  - Filter kategori (`CategoryFilterPicker`), filter dompet (saat memiliki >1 dompet), dan filter tanggal (`DateFilterPicker`: mode **Bulan**, **Tahun**, atau **Rentang Tanggal**).
- **Aksi & Pagination:** Edit/hapus langsung per item; pada mode akun, `GET /api/transactions` memuat 50 transaksi per halaman menggunakan cursor pagination.

---

## 7. Analisis per Siklus (`/analisis`)

Didefinisikan di `src/lib/analytics.ts`, `src/routes/api/transactions/analytics/+server.ts`, dan `src/routes/analisis/+page.svelte` (diakses langsung dari tab **Analisis** di `BottomNavBar`):

- Memakai **satu fungsi agregasi bersama** untuk Mode Tamu dan Mode Akun tanpa tabel database baru, membaca seluruh transaksi non-transfer pada rentang 6 siklus (tidak terbatasi 50 transaksi) agar angka cocok dengan `/riwayat`.
- Dilengkapi pemilih siklus gajian (maju/mundur & tombol kembali ke siklus berjalan) dan menangani siklus kosong dengan rapi.
- Menampilkan 5 blok analisis:
  1. **Ringkasan Siklus:** Total pemasukan, pengeluaran, dan selisih bersih.
  2. **Porsi Pengeluaran per Kategori:** Visual bar proporsi, nominal, jumlah transaksi, dan persentase.
  3. **Perbandingan vs Siklus Sebelumnya (per Kategori):** Perubahan nominal dan persentase (atau label `Baru`).
  4. **Tren 6 Siklus Terakhir:** Grafik batang pemasukan vs pengeluaran lintas 6 siklus dengan tooltip detail.
  5. **Lima Pengeluaran Terbesar:** Daftar 5 transaksi pengeluaran terbesar pada siklus terpilih.

---

## 8. Anggaran (Budget) Total & Per Kategori (`/profil/budgets`)

Didefinisikan di `src/lib/budget-helpers.ts`, `src/routes/profil/budgets/+page.svelte`, `src/lib/components/settings/BudgetCard.svelte`, dan `src/lib/components/dashboard/CategoryBudgetCard.svelte`:

- Menggunakan tabel `budgets` (baik budget total bulanan `category_id = NULL` maupun budget per kategori `category_id != NULL`, masing-masing dikunci dengan *partial unique index* dan `ON DELETE CASCADE` saat kategori dihapus).
- Perhitungan pemakaian mengikuti **siklus gajian** (`src/lib/cycle.ts`) dari seluruh transaksi `expense` pada siklus berjalan (via `GET /api/transactions/summary` di mode akun dan Dexie di mode tamu).
- Progress bar memiliki 3 status: **Normal (`< 80%`)**, **Peringatan (`80%–99%`)**, dan **Lewat batas (`≥ 100%`)**.
- Menampilkan peringatan non-blocking bila jumlah seluruh budget kategori melebihi budget total bulanan.
- Didukung penuh pada mode tamu maupun mode akun beserta migrasinya.

---

## 9. Manajemen Kategori (`/kategori` & `/profil/categories`)

- Menyediakan 6 kategori bawaan (*Makan & Minum*, *Transportasi*, *Belanja*, *Tagihan*, *Hiburan*, *Gaji*).
- Pengguna dapat menambah kategori kustom (nama, ikon preset, warna preset), mengubahnya di `/profil/categories`, dan menghapusnya; kategori bawaan dilindungi agar tidak dapat diubah/dihapus. Menghapus kategori kustom otomatis menghapus budget kategori terkait.

---

## 10. Siklus Gajian, Ekspor Data & Integrasi Google Sheets (`/profil`)

- **Siklus Gajian (`PaydaySetting` & `src/lib/cycle.ts`):** Mengatur tanggal *cut-off* pembukuan bulanan (`1–31`, default `27`) yang dipakai bersama di Dasbor, Budget, dan Analisis.
- **Ekspor CSV & PDF:** Mendukung rentang **Semua Waktu**, **Bulan Ini**, **Bulan Lalu**, **30 Hari**, atau **Kustom** untuk mengunduh `.csv` atau laporan tabel `.pdf` (`jspdf` & `jspdf-autotable`), dengan transaksi `transfer` dikecualikan agar total pemasukan/pengeluaran akurat.
- **Integrasi Google Sheets (`GoogleSheetsCard` — khusus pengguna login):** Koneksi OAuth Google, pembuatan spreadsheet `Uangmu - Keuangan (<email>)` berisi rumus ringkasan otomatis, sinkronisasi manual via tombol **Sync Sekarang** (mengecualikan `transfer`), dan pemutusan koneksi.

---

## 11. Autentikasi, Profil, Tema, Landing Page & Keamanan

- **Autentikasi:** Daftar, masuk, lupa/reset kata sandi via email, serta masuk dengan Google (`/api/auth/google`).
- **Edit Profil (`EditProfileModal`):** Ubah nama tampilan (maks 50 karakter) dan unggah foto profil (file maks 5 MB, dikompresi/crop di browser menjadi WebP `256x256` ke bucket `avatars`) dengan *lightbox* pratinjau.
- **13 Pilihan Tema (`src/lib/stores/theme.svelte.ts`):** *Slate Dark*, *Slate Light*, *Emerald Night*, *Rose Dusk*, *Violet Void*, *Amber Day*, *Ocean Deep*, *Forest*, *Sunset Glow*, *Arctic Frost*, *Lavender Mist*, *Cherry Blossom*, dan *Pink Leopard*.
- **Navigasi & Landing Page:** `BottomNavBar` floating pill 5 tab (**Beranda**, **Riwayat**, **Tambah** menonjol di tengah, **Analisis**, **Profil**) serta halaman pengenalan & FAQ di `/landing`.
- **Keamanan HTTP & Rate Limiting:** Header keamanan standar di `src/hooks.server.ts` (`X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Referrer-Policy`, `Permissions-Policy`) dan *rate limiting* pada endpoint AI serta batch transaksi.
