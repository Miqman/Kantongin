-- ============================================================
-- Tahap 3: Transaksi Berulang (Bulanan, Konfirmasi Manual)
-- Aditif & idempoten, aman dijalankan kapan saja setelah Tahap 2.
-- ============================================================

CREATE TABLE IF NOT EXISTS public.recurring_rules (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id      UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  wallet_id    UUID NOT NULL,
  category_id  UUID NOT NULL REFERENCES public.categories(id) ON DELETE RESTRICT,
  type         TEXT NOT NULL CHECK (type IN ('income', 'expense')),
  amount       NUMERIC NOT NULL CHECK (amount > 0),
  note         TEXT,
  day_of_month INT NOT NULL CHECK (day_of_month BETWEEN 1 AND 31),
  next_date    DATE NOT NULL,
  is_active    BOOLEAN NOT NULL DEFAULT true,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  FOREIGN KEY (wallet_id, user_id) REFERENCES public.wallets (id, user_id)
);

CREATE INDEX IF NOT EXISTS idx_recurring_rules_user_id ON public.recurring_rules(user_id);
CREATE INDEX IF NOT EXISTS idx_recurring_rules_next_date ON public.recurring_rules(user_id, is_active, next_date);

ALTER TABLE public.recurring_rules ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'recurring_rules' AND policyname = 'recurring_owner'
  ) THEN
    CREATE POLICY "recurring_owner" ON public.recurring_rules
      FOR ALL USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);
  END IF;
END $$;

ALTER TABLE public.transactions
  ADD COLUMN IF NOT EXISTS recurring_id UUID REFERENCES public.recurring_rules(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS recurring_date DATE;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'transactions_recurring_key'
  ) THEN
    ALTER TABLE public.transactions
      ADD CONSTRAINT transactions_recurring_key UNIQUE (recurring_id, recurring_date);
  END IF;
END $$;
