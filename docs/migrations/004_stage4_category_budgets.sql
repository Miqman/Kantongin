-- ============================================================
-- Tahap 4: Budget per Kategori (Reuse tabel public.budgets)
-- Idempoten: memastikan category_id nullable, FK ON DELETE CASCADE,
-- dan 2 partial unique index untuk budget global & budget kategori.
-- ============================================================

-- 1. Pastikan category_id nullable (untuk budget total bulanan)
ALTER TABLE public.budgets
  ALTER COLUMN category_id DROP NOT NULL;

-- 2. Pastikan FK budgets.category_id memakai ON DELETE CASCADE
DO $$
DECLARE
  fk_name text;
BEGIN
  SELECT conname INTO fk_name
  FROM pg_constraint
  WHERE conrelid = 'public.budgets'::regclass
    AND contype = 'f'
    AND confrelid = 'public.categories'::regclass;

  IF fk_name IS NOT NULL THEN
    EXECUTE format('ALTER TABLE public.budgets DROP CONSTRAINT %I', fk_name);
  END IF;
END $$;

ALTER TABLE public.budgets
  ADD CONSTRAINT budgets_category_id_fkey
  FOREIGN KEY (category_id) REFERENCES public.categories(id) ON DELETE CASCADE;

-- 3. Kunci keunikan memakai 2 partial unique index (karena NULL != NULL di UNIQUE biasa)
CREATE UNIQUE INDEX IF NOT EXISTS budgets_global_unique
  ON public.budgets (user_id, period)
  WHERE category_id IS NULL;

CREATE UNIQUE INDEX IF NOT EXISTS budgets_category_unique
  ON public.budgets (user_id, category_id, period)
  WHERE category_id IS NOT NULL;
