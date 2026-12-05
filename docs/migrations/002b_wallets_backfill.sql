-- ============================================================
-- Tahap 2 - Migrasi B (Backfill data lama, idempoten & aman untuk kode lama)
-- Membuat 'Dompet Utama' bagi user eksisting, mengisi wallet_id & type tanpa mengubah sign amount
-- ============================================================

INSERT INTO public.wallets (user_id, name, kind, initial_balance)
SELECT DISTINCT src.user_id, 'Dompet Utama', 'cash', 0
FROM (
  SELECT user_id FROM public.transactions
  UNION
  SELECT user_id FROM public.budgets
  UNION
  SELECT user_id FROM public.categories WHERE user_id IS NOT NULL
  UNION
  SELECT id AS user_id FROM public.profiles
) src
WHERE src.user_id IS NOT NULL
  AND NOT EXISTS (SELECT 1 FROM public.wallets w WHERE w.user_id = src.user_id);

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

-- View saldo per dompet memakai ABS(t.amount) agar akurat baik sebelum maupun sesudah Migrasi C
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
      WHEN t.type = 'income' THEN ABS(t.amount)
      WHEN t.type = 'expense' THEN -ABS(t.amount)
      WHEN t.type = 'transfer' AND t.wallet_id = w.id THEN -ABS(t.amount)
      WHEN t.type = 'transfer' AND t.to_wallet_id = w.id THEN ABS(t.amount)
      ELSE 0
    END
  ), 0) AS balance
FROM public.wallets w
LEFT JOIN public.transactions t
  ON w.id IN (t.wallet_id, t.to_wallet_id)
GROUP BY w.id;
