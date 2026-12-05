export type BudgetStatus = 'normal' | 'warning' | 'exceeded';

export interface BudgetLike {
  id: string;
  category_id: string | null;
  limit_amount: number;
  period: string;
}

export interface CategoryMetaLike {
  id: string;
  name: string;
  icon: string;
  color: string;
}

export interface TxWithCategoryLike {
  type?: string | null;
  amount: number;
  category_id?: string | null;
  to_wallet_id?: string | null;
}

function isExpenseTx(tx: TxWithCategoryLike): boolean {
  if (tx.type === 'expense') return true;
  if (tx.type === 'income' || tx.type === 'transfer') return false;
  if (tx.to_wallet_id) return false;
  return Number(tx.amount) > 0;
}

export interface CategoryBudgetProgress {
  budgetId: string;
  categoryId: string;
  categoryName: string;
  categoryIcon: string;
  categoryColor: string;
  limit: number;
  spent: number;
  remaining: number;
  percent: number;
  barPercent: number;
  status: BudgetStatus;
}

/**
 * Menentukan status pemakaian budget:
 * - normal: < 80%
 * - warning: >= 80% dan < 100%
 * - exceeded: >= 100%
 */
export function evaluateBudgetStatus(spent: number, limit: number): BudgetStatus {
  if (limit <= 0) return 'normal';
  const ratio = spent / limit;
  if (ratio >= 1) return 'exceeded';
  if (ratio >= 0.8) return 'warning';
  return 'normal';
}

/**
 * Menjumlahkan pengeluaran (expense saja — transfer & income dikecualikan)
 * per category_id.
 */
export function computeCategorySpendMap(
  transactions: TxWithCategoryLike[]
): Record<string, number> {
  const map: Record<string, number> = {};
  for (const tx of transactions) {
    if (!isExpenseTx(tx)) continue;
    if (!tx.category_id) continue;
    map[tx.category_id] = (map[tx.category_id] ?? 0) + Math.abs(Number(tx.amount) || 0);
  }
  return map;
}

/**
 * Menghitung progres setiap budget kategori bulanan dan mengurutkannya
 * dari persentase pemakaian tertinggi (paling mendekati / melewati batas).
 */
export function computeCategoryBudgetProgress(
  budgets: BudgetLike[],
  categorySpendMap: Record<string, number>,
  categories: CategoryMetaLike[]
): CategoryBudgetProgress[] {
  const catMap = new Map(categories.map((c) => [c.id, c]));

  return budgets
    .filter((b) => b.period === 'monthly' && b.category_id !== null)
    .map((b) => {
      const categoryId = b.category_id!;
      const cat = catMap.get(categoryId);
      const limit = Number(b.limit_amount) || 0;
      const spent = Number(categorySpendMap[categoryId] ?? 0);
      const percent = limit > 0 ? (spent / limit) * 100 : 0;

      return {
        budgetId: b.id,
        categoryId,
        categoryName: cat?.name ?? 'Kategori',
        categoryIcon: cat?.icon ?? 'category',
        categoryColor: cat?.color ?? '#6366f1',
        limit,
        spent,
        remaining: limit - spent,
        percent,
        barPercent: Math.min(100, Math.max(0, percent)),
        status: evaluateBudgetStatus(spent, limit),
      };
    })
    .sort((a, b) => {
      if (b.percent !== a.percent) return b.percent - a.percent;
      return b.spent - a.spent;
    });
}

/**
 * Mengambil maksimal `count` (default 3) kategori yang paling mendekati / melewati batas.
 */
export function getTopCategoryBudgets(
  progressList: CategoryBudgetProgress[],
  count = 3
): CategoryBudgetProgress[] {
  return progressList.slice(0, count);
}

/**
 * Mengecek apakah total seluruh budget kategori bulanan melebihi budget bulanan total.
 */
export function checkCategoryBudgetTotalWarning(budgets: BudgetLike[]): {
  exceedsTotal: boolean;
  totalBudget: number;
  sumCategoryBudgets: number;
} {
  const monthlyBudgets = budgets.filter((b) => b.period === 'monthly');
  const totalBudget = monthlyBudgets
    .filter((b) => !b.category_id)
    .reduce((sum, b) => sum + (Number(b.limit_amount) || 0), 0);
  const sumCategoryBudgets = monthlyBudgets
    .filter((b) => Boolean(b.category_id))
    .reduce((sum, b) => sum + (Number(b.limit_amount) || 0), 0);

  return {
    exceedsTotal: totalBudget > 0 && sumCategoryBudgets > totalBudget,
    totalBudget,
    sumCategoryBudgets,
  };
}
