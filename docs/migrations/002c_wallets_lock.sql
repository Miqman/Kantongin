-- ============================================================
-- Tahap 2 - Migrasi C (Kunci aturan & normalisasi amount > 0)
-- PENTING: Jalankan setelah kode baru aktif, dan ulangi backfill untuk baris transisi.
-- ============================================================

-- 1. Ulangi backfill bila ada transaksi yang ditulis kode lama saat transisi
INSERT INTO public.wallets (user_id, name, kind, initial_balance)
SELECT DISTINCT t.user_id, 'Dompet Utama', 'cash', 0
FROM public.transactions t
WHERE NOT EXISTS (SELECT 1 FROM public.wallets w WHERE w.user_id = t.user_id);

UPDATE public.transactions t
SET
  wallet_id = COALESCE(t.wallet_id, w.id),
  type = COALESCE(t.type, CASE WHEN t.amount < 0 THEN 'income' ELSE 'expense' END)
FROM (
  SELECT DISTINCT ON (user_id) id, user_id
  FROM public.wallets
  ORDER BY user_id, (name = 'Dompet Utama') DESC, created_at ASC
) w
WHERE w.user_id = t.user_id
  AND (t.wallet_id IS NULL OR t.type IS NULL);

-- 2. Normalisasi amount menjadi selalu positif (> 0)
UPDATE public.transactions
SET amount = ABS(amount)
WHERE amount < 0;

-- 3. Kunci nullability kolom
ALTER TABLE public.transactions
  ALTER COLUMN wallet_id SET NOT NULL,
  ALTER COLUMN type SET NOT NULL,
  ALTER COLUMN category_id DROP NOT NULL;

-- 4. Tambah check constraints secara idempoten
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'transactions_amount_positive') THEN
    ALTER TABLE public.transactions
      ADD CONSTRAINT transactions_amount_positive CHECK (amount > 0);
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'transactions_type_check') THEN
    ALTER TABLE public.transactions
      ADD CONSTRAINT transactions_type_check CHECK (type IN ('income', 'expense', 'transfer'));
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'transactions_shape_check') THEN
    ALTER TABLE public.transactions
      ADD CONSTRAINT transactions_shape_check CHECK (
        (type = 'transfer' AND to_wallet_id IS NOT NULL AND to_wallet_id <> wallet_id AND category_id IS NULL)
        OR
        (type <> 'transfer' AND to_wallet_id IS NULL AND category_id IS NOT NULL)
      );
  END IF;
END $$;

-- 5. Pastikan view wallet_balances ter-update
CREATE OR REPLACE VIEW public.wallet_balances WITH (security_invoker = true) AS
SELECT
  w.id,
  w.user_id,
  w.name,
  w.kind,
  w.initial_balance,
  w.is_archived,
  w.created_at,
  w.initial_balance + COALESCE(SUM(
    CASE
      WHEN t.type = 'income' THEN t.amount
      WHEN t.type = 'expense' THEN -t.amount
      WHEN t.type = 'transfer' AND t.wallet_id = w.id THEN -t.amount
      WHEN t.type = 'transfer' AND t.to_wallet_id = w.id THEN t.amount
      ELSE 0
    END
  ), 0) AS balance
FROM public.wallets w
LEFT JOIN public.transactions t
  ON w.id IN (t.wallet_id, t.to_wallet_id)
GROUP BY w.id;
