# Rencana Pengembangan Uangmu

Dec 4, 2026 · @rikuy

Kerjakan lima tahap secara berurutan, dan rilis satu tahap sebelum mulai tahap berikutnya. Rencana ini disusun dari DOCS.md, bukan dari kode. Nama tabel dan kolom lama (`transactions`, `categories`, `user_id`, `type`, `amount`, `category_id`, `date`, `note`) adalah asumsi, jadi cocokkan dulu dengan skema aslimu.

| Tahap | Hasil | Selesai kalau |
| --- | --- | --- |
| 1. Data dobel | Migrasi tamu aman diulang | Gagal di tengah lalu diulang, jumlah data tetap sama |
| 2. Multi-dompet | Saldo per dompet dan transfer | Total saldo sama sebelum dan sesudah migrasi |
| 3. Transaksi berulang | Pengingat yang tinggal dikonfirmasi | Satu jadwal hanya tercatat sekali per periode |
| 4. Budget kategori | Batas dan peringatan per pos | Angka mengikuti siklus gajian |
| 5. Analisis | Halaman ringkasan per siklus | Totalnya cocok dengan riwayat |

## Tahap 1: cek risiko data dobel

Risikonya ada kalau sebagian batch (maks 50 transaksi) sudah tersimpan, lalu proses gagal dan diulang. Ini belum terbukti terjadi, jadi reproduksi dulu.

- [ ] Backup database (`supabase db dump`, untuk skema dan data secara terpisah) dan coba restore ke database lokal
- [ ] Buat 120 transaksi di mode tamu, gagalkan request batch kedua, lalu login ulang dan hitung barisnya
- [ ] Ulangi dengan dua tab yang login bersamaan
- [ ] Cek apakah kategori kustom dan budget juga bisa dobel

Perbaikannya:

1. Beri setiap transaksi `client_id` (`crypto.randomUUID()`) saat dibuat. Untuk data lama di IndexedDB, isi lewat upgrade versi Dexie sebelum migrasi.
2. Tambahkan constraint unik di server.
3. Ubah insert batch menjadi `upsert` dengan `onConflict: 'user_id,client_id'` dan `ignoreDuplicates: true`.
4. Hapus data lokal hanya setelah semua batch berhasil.

```sql
alter table transactions add column client_id uuid;
alter table transactions
  add constraint transactions_user_client_key unique (user_id, client_id);
```

Untuk mencari yang mungkin sudah dobel, jalankan query ini. Periksa hasilnya manual, karena dua transaksi identik bisa saja sah.

```sql
select user_id, date, type, amount, category_id, note, count(*)
from transactions
group by user_id, date, type, amount, category_id, note
having count(*) > 1;
```

## Tahap 2: multi-dompet dan transfer

Semua transaksi lama dipindahkan ke satu "Dompet Utama", jadi total saldo tidak berubah. Transfer disimpan sebagai satu baris dengan dompet asal dan tujuan.

**Migrasi A (aman untuk kode lama):**

```sql
create table wallets (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  name text not null,
  kind text not null check (kind in ('cash','bank','ewallet')),
  initial_balance bigint not null default 0,
  is_archived boolean not null default false,
  created_at timestamptz not null default now(),
  unique (id, user_id)
);
alter table wallets enable row level security;
create policy wallets_owner on wallets for all
  using (auth.uid() = user_id) with check (auth.uid() = user_id);

alter table transactions
  add column wallet_id uuid,
  add column to_wallet_id uuid,
  add foreign key (wallet_id, user_id) references wallets (id, user_id),
  add foreign key (to_wallet_id, user_id) references wallets (id, user_id);
```

**Migrasi B (isi data lama):**

```sql
insert into wallets (user_id, name, kind)
select distinct t.user_id, 'Dompet Utama', 'cash' from transactions t
where not exists (select 1 from wallets w where w.user_id = t.user_id);

update transactions t set wallet_id = w.id from wallets w
where w.user_id = t.user_id and w.name = 'Dompet Utama' and t.wallet_id is null;
```

**Migrasi C (setelah kode baru ter-deploy):** jalankan ulang B dulu, baru kunci aturannya.

```sql
alter table transactions alter column wallet_id set not null;
alter table transactions alter column category_id drop not null;
alter table transactions drop constraint transactions_type_check; -- sesuaikan namanya
alter table transactions add constraint transactions_type_check
  check (type in ('income','expense','transfer'));
alter table transactions add constraint transactions_shape_check check (
  (type = 'transfer' and to_wallet_id is not null
    and to_wallet_id <> wallet_id and category_id is null)
  or (type <> 'transfer' and to_wallet_id is null and category_id is not null));

create view wallet_balances with (security_invoker = true) as
select w.id, w.user_id, w.name,
  w.initial_balance + coalesce(sum(case
    when t.type = 'income' then t.amount
    when t.type = 'expense' then -t.amount
    when t.wallet_id = w.id then -t.amount
    else t.amount end), 0) as balance
from wallets w
left join transactions t on w.id in (t.wallet_id, t.to_wallet_id)
group by w.id;
```

Transfer baru bisa dibuat setelah C, jadi aktifkan UI-nya paling akhir.

- [ ] Uji A, B, C di salinan database, dan bandingkan total saldo per user sebelum dan sesudah
- [ ] Buat dompet default untuk user baru
- [ ] API: wajibkan `wallet_id`, terima tipe `transfer`
- [ ] Dexie: tambah tabel dompet dan upgrade data tamu
- [ ] Migrasi tamu: kirim dompet dulu, baru transaksi
- [ ] Biaya admin transfer dicatat sebagai pengeluaran terpisah
- [ ] Pastikan transfer tidak terhitung di dasbor, budget, CSV/PDF, dan Google Sheets
- [ ] UI: kelola dompet, saldo awal, pilih dompet di form, hasil suara dan scan struk

## Tahap 3: transaksi berulang

Versi pertama cukup bulanan dengan konfirmasi manual, tanpa cron. Saat aplikasi dibuka, jadwal yang jatuh tempo muncul di dasbor dengan tombol Catat atau Lewati.

```sql
create table recurring_rules (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  wallet_id uuid not null,
  category_id uuid not null,
  type text not null check (type in ('income','expense')),
  amount bigint not null check (amount > 0),
  note text,
  day_of_month int not null check (day_of_month between 1 and 31),
  next_date date not null,
  is_active boolean not null default true,
  foreign key (wallet_id, user_id) references wallets (id, user_id)
);
alter table recurring_rules enable row level security;
create policy recurring_owner on recurring_rules for all
  using (auth.uid() = user_id) with check (auth.uid() = user_id);

alter table transactions
  add column recurring_id uuid references recurring_rules(id) on delete set null,
  add column recurring_date date,
  add constraint transactions_recurring_key unique (recurring_id, recurring_date);
```

- [ ] Tanggal 29–31 jatuh ke hari terakhir bulan yang lebih pendek, lalu kembali ke tanggal asli
- [ ] Hitung "hari ini" dengan zona waktu pengguna, bukan UTC server
- [ ] Jadwal yang terlewat beberapa bulan muncul satu per periode
- [ ] Catat dan Lewati sama-sama memajukan `next_date`
- [ ] Klik ganda tidak membuat dua transaksi
- [ ] Dukung mode tamu di Dexie dan ikutkan saat migrasi ke cloud

## Tahap 4: budget per kategori

Budget total yang sekarang tetap ada, dan budget kategori bersifat opsional. Periodenya mengikuti siklus gajian di `src/lib/cycle.ts`.

```sql
create table category_budgets (
  user_id uuid not null references auth.users(id) on delete cascade,
  category_id uuid not null, -- samakan tipenya dengan categories.id
  amount bigint not null check (amount > 0),
  primary key (user_id, category_id)
);
alter table category_budgets enable row level security;
create policy category_budgets_owner on category_budgets for all
  using (auth.uid() = user_id) with check (auth.uid() = user_id);
```

- [ ] Atur batas per kategori di halaman profil
- [ ] Progress bar: normal, peringatan di 80%, lewat di 100%
- [ ] Tampilkan di dasbor tiga kategori yang paling mendekati batas
- [ ] Beri tahu kalau jumlah budget kategori melebihi budget total
- [ ] Hapus budgetnya saat kategori dihapus
- [ ] Dukung mode tamu dan migrasinya

## Tahap 5: analisis

Satu halaman `/analisis` dengan pemilih siklus, tanpa tabel database baru. Transfer tidak ikut dihitung.

1. Total pemasukan, pengeluaran, dan selisihnya
2. Porsi pengeluaran per kategori
3. Perbandingan dengan siklus sebelumnya, per kategori
4. Tren 6 siklus terakhir
5. Lima pengeluaran terbesar

- [ ] Buat satu fungsi agregasi yang dipakai mode tamu dan akun
- [ ] Jangan hitung dari 50 transaksi yang sedang dimuat; ambil seluruh rentang siklus
- [ ] Tangani siklus kosong
- [ ] Cocokkan totalnya dengan halaman riwayat
