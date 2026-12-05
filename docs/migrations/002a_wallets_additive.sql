-- ============================================================
-- Tahap 2 - Migrasi A (Aditif, aman untuk kode lama)
-- Menambah tabel wallets + kolom opsional type, wallet_id, to_wallet_id pada transactions
-- ============================================================

CREATE TABLE IF NOT EXISTS public.wallets (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id         UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  name            TEXT NOT NULL,
  kind            TEXT NOT NULL CHECK (kind IN ('cash', 'bank', 'ewallet')),
  initial_balance NUMERIC NOT NULL DEFAULT 0,
  is_archived     BOOLEAN NOT NULL DEFAULT false,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (id, user_id)
);

CREATE INDEX IF NOT EXISTS idx_wallets_user_id ON public.wallets(user_id);

ALTER TABLE public.wallets ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'wallets' AND policyname = 'wallets_owner'
  ) THEN
    CREATE POLICY "wallets_owner" ON public.wallets
      FOR ALL USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);
  END IF;
END $$;

ALTER TABLE public.transactions
  ADD COLUMN IF NOT EXISTS type TEXT,
  ADD COLUMN IF NOT EXISTS wallet_id UUID,
  ADD COLUMN IF NOT EXISTS to_wallet_id UUID;

CREATE INDEX IF NOT EXISTS idx_transactions_wallet_id ON public.transactions(wallet_id);
CREATE INDEX IF NOT EXISTS idx_transactions_to_wallet_id ON public.transactions(to_wallet_id);

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'transactions_wallet_fk'
  ) THEN
    ALTER TABLE public.transactions
      ADD CONSTRAINT transactions_wallet_fk
      FOREIGN KEY (wallet_id, user_id) REFERENCES public.wallets (id, user_id);
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'transactions_to_wallet_fk'
  ) THEN
    ALTER TABLE public.transactions
      ADD CONSTRAINT transactions_to_wallet_fk
      FOREIGN KEY (to_wallet_id, user_id) REFERENCES public.wallets (id, user_id);
  END IF;
END $$;
