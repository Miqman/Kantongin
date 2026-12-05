-- ============================================================
-- Tahap 1: Idempotensi Migrasi Tamu & Anti Data Dobel
-- Jalankan di Supabase Dashboard -> SQL Editor
-- ============================================================

-- 1. Tambah kolom client_id untuk idempotensi batch upsert
ALTER TABLE public.transactions
  ADD COLUMN IF NOT EXISTS client_id UUID;

-- 2. Tambah constraint unik (user_id, client_id) secara idempoten
-- Catatan: Nilai client_id NULL pada data historis tidak saling bertabrakan di PostgreSQL.
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'transactions_user_client_key'
  ) THEN
    ALTER TABLE public.transactions
      ADD CONSTRAINT transactions_user_client_key UNIQUE (user_id, client_id);
  END IF;
END $$;

-- ============================================================
-- Audit Manual Kemungkinan Data Dobel Historis (Opsional)
-- Sesuaikan dengan skema aktual (sebelum ada kolom type: sign amount membedakan income/expense).
-- Periksa hasilnya secara manual sebelum menghapus apa pun, karena dua transaksi identik bisa sah.
-- ============================================================
-- SELECT
--   user_id,
--   date::date AS tx_date,
--   amount,
--   category_id,
--   COALESCE(note, '') AS note,
--   COUNT(*) AS duplicate_count
-- FROM public.transactions
-- GROUP BY user_id, date::date, amount, category_id, COALESCE(note, '')
-- HAVING COUNT(*) > 1
-- ORDER BY duplicate_count DESC;
