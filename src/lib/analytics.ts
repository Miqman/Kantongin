// ── Agregasi Analisis per Siklus Gajian (Pure, dipakai Mode Tamu & Mode Akun) ─

export interface AnalyticsTxLike {
  id: string;
  type?: string | null;
  amount: number;
  category_id?: string | null;
  category?: { id: string; name: string; icon: string; color: string } | null;
  wallet_id?: string | null;
  to_wallet_id?: string | null;
  note?: string | null;
  date: string;
}

export interface AnalyticsCategoryLike {
  id: string;
  name: string;
  icon: string;
  color: string;
}

export interface CycleRange {
  start: string;      // YYYY-MM-DD
  end: string;        // YYYY-MM-DD
  label: string;      // e.g. "27 Nov - 26 Des"
  shortLabel: string; // e.g. "Nov-Des" / "Des"
}

export interface CategoryShareItem {
  categoryId: string;
  name: string;
  icon: string;
  color: string;
  amount: number;
  sharePercent: number;
  txCount: number;
}

export interface CategoryComparisonItem {
  categoryId: string;
  name: string;
  icon: string;
  color: string;
  currentAmount: number;
  previousAmount: number;
  deltaAmount: number;
  deltaPercent: number | null; // null bila previousAmount === 0 dan currentAmount > 0 ("Baru")
}

export interface CycleTrendPoint {
  start: string;
  end: string;
  label: string;
  shortLabel: string;
  income: number;
  expense: number;
  net: number;
}

export interface TopExpenseItem {
  id: string;
  amount: number;
  date: string;
  note: string;
  categoryName: string;
  categoryIcon: string;
  categoryColor: string;
  walletId: string | null;
}

export interface CycleAnalysisResult {
  cycle: CycleRange;
  previousCycle: CycleRange;
  isEmpty: boolean;
  transactionCount: number;
  totals: {
    income: number;
    expense: number;
    net: number;
    previousIncome: number;
    previousExpense: number;
    previousNet: number;
  };
  categoryShares: CategoryShareItem[];
  categoryComparisons: CategoryComparisonItem[];
  trend6Cycles: CycleTrendPoint[];
  topExpenses: TopExpenseItem[];
}

const ID_MONTHS = [
  'Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun',
  'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des',
];

const pad2 = (n: number) => String(n).padStart(2, '0');

function fmtDate(d: Date): string {
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}

function resolveType(tx: AnalyticsTxLike): 'income' | 'expense' | 'transfer' {
  if (tx.type === 'income' || tx.type === 'expense' || tx.type === 'transfer') {
    return tx.type;
  }
  if (tx.to_wallet_id) return 'transfer';
  return Number(tx.amount) < 0 ? 'income' : 'expense';
}

function absAmount(tx: AnalyticsTxLike): number {
  return Math.abs(Number(tx.amount) || 0);
}

function formatRangeLabels(start: Date, end: Date): { label: string; shortLabel: string } {
  const d1 = start.getDate();
  const m1 = ID_MONTHS[start.getMonth()];
  const d2 = end.getDate();
  const m2 = ID_MONTHS[end.getMonth()];

  if (start.getMonth() === end.getMonth() && start.getFullYear() === end.getFullYear()) {
    return {
      label: `${d1} - ${d2} ${m1} ${end.getFullYear()}`,
      shortLabel: `${m1}`,
    };
  }
  return {
    label: `${d1} ${m1} - ${d2} ${m2} ${end.getFullYear()}`,
    shortLabel: `${m1}/${m2}`,
  };
}

/**
 * Menghitung rentang siklus ke-`offset` mundur dari tanggal referensi `nowISO` (YYYY-MM-DD).
 * `offset = 0` adalah siklus berjalan; `offset = 1` adalah 1 siklus sebelumnya, dst.
 */
export function getPaydayCycleByOffset(
  nowISO: string,
  paydayDay: number = 27,
  offset: number = 0
): CycleRange {
  const targetDay = Math.max(1, Math.min(31, Math.floor(paydayDay || 27)));
  const safeOffset = Math.max(0, Math.floor(offset || 0));

  const [y, m1, d] = nowISO.slice(0, 10).split('-').map(Number);
  let baseYear = y;
  let baseMonth0 = m1 - 1;

  if (d < targetDay) {
    baseMonth0 -= 1;
  }

  // Mundur sebanyak `safeOffset` bulan
  const totalStartMonths = baseYear * 12 + baseMonth0 - safeOffset;
  const startYear = Math.floor(totalStartMonths / 12);
  const startMonth0 = ((totalStartMonths % 12) + 12) % 12;

  const maxStartDays = new Date(startYear, startMonth0 + 1, 0).getDate();
  const startDate = new Date(startYear, startMonth0, Math.min(targetDay, maxStartDays));

  const totalNextMonths = totalStartMonths + 1;
  const nextYear = Math.floor(totalNextMonths / 12);
  const nextMonth0 = ((totalNextMonths % 12) + 12) % 12;
  const maxNextDays = new Date(nextYear, nextMonth0 + 1, 0).getDate();
  const nextStartDate = new Date(nextYear, nextMonth0, Math.min(targetDay, maxNextDays));

  const endDate = new Date(nextStartDate);
  endDate.setDate(endDate.getDate() - 1);

  const { label, shortLabel } = formatRangeLabels(startDate, endDate);
  return {
    start: fmtDate(startDate),
    end: fmtDate(endDate),
    label,
    shortLabel,
  };
}

/**
 * Menghasilkan 6 siklus berurutan dari terlama hingga siklus terpilih (`offset`).
 */
export function getSixCycleRanges(
  nowISO: string,
  paydayDay: number = 27,
  offset: number = 0
): CycleRange[] {
  const ranges: CycleRange[] = [];
  for (let i = 5; i >= 0; i--) {
    ranges.push(getPaydayCycleByOffset(nowISO, paydayDay, offset + i));
  }
  return ranges;
}

/**
 * Fungsi agregasi tunggal untuk halaman /analisis (dipakai Mode Tamu & Mode Akun).
 * Mengecualikan seluruh transaksi bertipe `transfer`.
 */
export function computeCycleAnalysis(
  transactions: AnalyticsTxLike[],
  categories: AnalyticsCategoryLike[],
  nowISO: string,
  paydayDay: number = 27,
  offset: number = 0
): CycleAnalysisResult {
  const sixCycles = getSixCycleRanges(nowISO, paydayDay, offset);
  const currentCycle = sixCycles[5];
  const previousCycle = sixCycles[4];
  const catMap = new Map(categories.map((c) => [c.id, c]));

  const nonTransferTxs = transactions.filter((tx) => resolveType(tx) !== 'transfer');

  const txInRange = (tx: AnalyticsTxLike, r: CycleRange) => {
    const d = tx.date ? tx.date.slice(0, 10) : '';
    return d >= r.start && d <= r.end;
  };

  // 1. Tren 6 siklus terakhir
  const trend6Cycles: CycleTrendPoint[] = sixCycles.map((r) => {
    let income = 0;
    let expense = 0;
    for (const tx of nonTransferTxs) {
      if (!txInRange(tx, r)) continue;
      const type = resolveType(tx);
      const amt = absAmount(tx);
      if (type === 'income') income += amt;
      else if (type === 'expense') expense += amt;
    }
    return {
      start: r.start,
      end: r.end,
      label: r.label,
      shortLabel: r.shortLabel,
      income,
      expense,
      net: income - expense,
    };
  });

  const currentPoint = trend6Cycles[5];
  const prevPoint = trend6Cycles[4];

  const currentTxs = nonTransferTxs.filter((tx) => txInRange(tx, currentCycle));
  const previousTxs = nonTransferTxs.filter((tx) => txInRange(tx, previousCycle));

  // 2. Porsi pengeluaran per kategori (siklus terpilih)
  const curCatAgg = new Map<string, { amount: number; count: number; meta: AnalyticsCategoryLike }>();
  const resolveCategoryMeta = (tx: AnalyticsTxLike): AnalyticsCategoryLike => {
    if (tx.category) return tx.category;
    if (tx.category_id && catMap.has(tx.category_id)) return catMap.get(tx.category_id)!;
    return {
      id: tx.category_id || 'uncategorized',
      name: 'Tanpa Kategori',
      icon: 'category',
      color: '#64748b',
    };
  };

  const currentExpenseTxs: AnalyticsTxLike[] = [];

  for (const tx of currentTxs) {
    if (resolveType(tx) !== 'expense') continue;
    currentExpenseTxs.push(tx);
    const meta = resolveCategoryMeta(tx);
    const existing = curCatAgg.get(meta.id);
    const amt = absAmount(tx);
    if (existing) {
      existing.amount += amt;
      existing.count += 1;
    } else {
      curCatAgg.set(meta.id, { amount: amt, count: 1, meta });
    }
  }

  const totalExpense = currentPoint.expense;
  const categoryShares: CategoryShareItem[] = Array.from(curCatAgg.values())
    .map((entry) => ({
      categoryId: entry.meta.id,
      name: entry.meta.name,
      icon: entry.meta.icon,
      color: entry.meta.color,
      amount: entry.amount,
      sharePercent: totalExpense > 0 ? (entry.amount / totalExpense) * 100 : 0,
      txCount: entry.count,
    }))
    .sort((a, b) => b.amount - a.amount);

  // 3. Perbandingan pengeluaran per kategori vs siklus sebelumnya
  const prevCatAgg = new Map<string, { amount: number; meta: AnalyticsCategoryLike }>();
  for (const tx of previousTxs) {
    if (resolveType(tx) !== 'expense') continue;
    const meta = resolveCategoryMeta(tx);
    const existing = prevCatAgg.get(meta.id);
    const amt = absAmount(tx);
    if (existing) {
      existing.amount += amt;
    } else {
      prevCatAgg.set(meta.id, { amount: amt, meta });
    }
  }

  const allCategoryIds = new Set<string>([...curCatAgg.keys(), ...prevCatAgg.keys()]);
  const categoryComparisons: CategoryComparisonItem[] = Array.from(allCategoryIds)
    .map((catId) => {
      const cur = curCatAgg.get(catId);
      const prev = prevCatAgg.get(catId);
      const meta = cur?.meta ?? prev!.meta;
      const currentAmount = cur?.amount ?? 0;
      const previousAmount = prev?.amount ?? 0;
      const deltaAmount = currentAmount - previousAmount;
      const deltaPercent =
        previousAmount > 0
          ? (deltaAmount / previousAmount) * 100
          : currentAmount > 0
            ? null
            : 0;

      return {
        categoryId: catId,
        name: meta.name,
        icon: meta.icon,
        color: meta.color,
        currentAmount,
        previousAmount,
        deltaAmount,
        deltaPercent,
      };
    })
    .sort((a, b) => Math.abs(b.deltaAmount) - Math.abs(a.deltaAmount));

  // 4. Lima pengeluaran terbesar pada siklus terpilih
  const topExpenses: TopExpenseItem[] = currentExpenseTxs
    .map((tx) => {
      const meta = resolveCategoryMeta(tx);
      return {
        id: tx.id,
        amount: absAmount(tx),
        date: tx.date.slice(0, 10),
        note: (tx.note ?? '').trim() || meta.name,
        categoryName: meta.name,
        categoryIcon: meta.icon,
        categoryColor: meta.color,
        walletId: tx.wallet_id ?? null,
      };
    })
    .sort((a, b) => {
      if (b.amount !== a.amount) return b.amount - a.amount;
      return b.date.localeCompare(a.date);
    })
    .slice(0, 5);

  return {
    cycle: currentCycle,
    previousCycle,
    isEmpty: currentTxs.length === 0,
    transactionCount: currentTxs.length,
    totals: {
      income: currentPoint.income,
      expense: currentPoint.expense,
      net: currentPoint.net,
      previousIncome: prevPoint.income,
      previousExpense: prevPoint.expense,
      previousNet: prevPoint.net,
    },
    categoryShares,
    categoryComparisons,
    trend6Cycles,
    topExpenses,
  };
}
