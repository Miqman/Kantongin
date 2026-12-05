export type WalletKindLike = 'cash' | 'bank' | 'ewallet';
export type TxTypeLike = 'income' | 'expense' | 'transfer';

export interface TxLike {
  type?: string | null;
  amount: number;
  date?: string;
  wallet_id?: string | null;
  to_wallet_id?: string | null;
}

export interface WalletLike {
  id: string;
  name: string;
  kind: WalletKindLike;
  initial_balance: number;
  is_archived: boolean;
}

/**
 * Menentukan tipe transaksi secara konsisten.
 * Tetap kompatibel dengan data historis yang belum memiliki kolom `type` (amount < 0 = income).
 */
export function resolveTxType(tx: TxLike): TxTypeLike {
  if (tx.type === 'income' || tx.type === 'expense' || tx.type === 'transfer') {
    return tx.type;
  }
  if (tx.to_wallet_id) return 'transfer';
  return Number(tx.amount) < 0 ? 'income' : 'expense';
}

export function txAbsAmount(tx: Pick<TxLike, 'amount'>): number {
  return Math.abs(Number(tx.amount) || 0);
}

/**
 * Menghitung saldo akhir per dompet dari initial_balance + seluruh transaksi.
 * Transfer mengurangi dompet asal (wallet_id) dan menambah dompet tujuan (to_wallet_id),
 * sehingga total saldo gabungan lintas dompet selalu invariant terhadap transfer.
 */
export function computeWalletBalances<T extends WalletLike>(
  wallets: T[],
  transactions: TxLike[]
): Array<T & { balance: number }> {
  const balanceMap = new Map<string, number>();
  for (const w of wallets) {
    balanceMap.set(w.id, Number(w.initial_balance) || 0);
  }

  for (const tx of transactions) {
    const type = resolveTxType(tx);
    const amt = txAbsAmount(tx);
    if (amt === 0) continue;

    if (type === 'income') {
      if (tx.wallet_id && balanceMap.has(tx.wallet_id)) {
        balanceMap.set(tx.wallet_id, balanceMap.get(tx.wallet_id)! + amt);
      }
    } else if (type === 'expense') {
      if (tx.wallet_id && balanceMap.has(tx.wallet_id)) {
        balanceMap.set(tx.wallet_id, balanceMap.get(tx.wallet_id)! - amt);
      }
    } else if (type === 'transfer') {
      if (tx.wallet_id && balanceMap.has(tx.wallet_id)) {
        balanceMap.set(tx.wallet_id, balanceMap.get(tx.wallet_id)! - amt);
      }
      if (tx.to_wallet_id && balanceMap.has(tx.to_wallet_id)) {
        balanceMap.set(tx.to_wallet_id, balanceMap.get(tx.to_wallet_id)! + amt);
      }
    }
  }

  return wallets.map((w) => ({
    ...w,
    balance: balanceMap.get(w.id) ?? Number(w.initial_balance) ?? 0,
  }));
}

/**
 * Menghitung ringkasan keuangan dengan mengecualikan transaksi `transfer`
 * dari total pemasukan, pengeluaran, pengeluaran hari ini, dan pertumbuhan siklus.
 */
export function computeFinancialSummary(
  allTxs: TxLike[],
  monthTxs: TxLike[],
  prevMonthTxs: TxLike[],
  todayStr: string,
  wallets?: WalletLike[]
): {
  totalDanaAllTime: number;
  totalDanaBulanIni: number;
  totalBulanIni: number;
  totalHariIni: number;
  growthBulanIni: number;
} {
  let atIncome = 0;
  let atExpense = 0;
  for (const t of allTxs) {
    const type = resolveTxType(t);
    const amt = txAbsAmount(t);
    if (type === 'income') atIncome += amt;
    else if (type === 'expense') atExpense += amt;
  }

  const initialSum = wallets
    ? wallets.reduce((s, w) => s + (Number(w.initial_balance) || 0), 0)
    : 0;
  const totalDanaAllTime = initialSum + atIncome - atExpense;

  let mIncome = 0;
  let mExpense = 0;
  let todayExp = 0;
  for (const t of monthTxs) {
    const type = resolveTxType(t);
    const amt = txAbsAmount(t);
    if (type === 'income') {
      mIncome += amt;
    } else if (type === 'expense') {
      mExpense += amt;
      const dStr = t.date ? String(t.date).slice(0, 10) : '';
      if (todayStr && dStr === todayStr) {
        todayExp += amt;
      }
    }
  }
  const totalDanaBulanIni = mIncome - mExpense;

  let pIncome = 0;
  let pExpense = 0;
  for (const t of prevMonthTxs) {
    const type = resolveTxType(t);
    const amt = txAbsAmount(t);
    if (type === 'income') pIncome += amt;
    else if (type === 'expense') pExpense += amt;
  }
  const pBalance = pIncome - pExpense;

  let growthBulanIni = 0;
  if (pBalance !== 0) {
    growthBulanIni = ((totalDanaBulanIni - pBalance) / Math.abs(pBalance)) * 100;
  } else if (totalDanaBulanIni !== 0) {
    growthBulanIni = 100;
  }

  return {
    totalDanaAllTime,
    totalDanaBulanIni,
    totalBulanIni: mExpense,
    totalHariIni: todayExp,
    growthBulanIni,
  };
}

/**
 * Rencana migrasi dompet tamu -> server tanpa duplikasi nama.
 */
export function planWalletMigration(
  localWallets: WalletLike[],
  serverWallets: Array<{ id: string; name: string }>
): {
  walletIdMap: Map<string, string>;
  walletsToCreate: Array<{
    localId: string;
    name: string;
    kind: WalletKindLike;
    initial_balance: number;
    is_archived: boolean;
  }>;
  duplicateLocalToPrimary: Map<string, string>;
} {
  const serverByName = new Map<string, string>();
  for (const w of serverWallets) {
    const key = w.name.trim().toLowerCase();
    if (key && !serverByName.has(key)) {
      serverByName.set(key, w.id);
    }
  }

  const walletIdMap = new Map<string, string>();
  const walletsToCreate: Array<{
    localId: string;
    name: string;
    kind: WalletKindLike;
    initial_balance: number;
    is_archived: boolean;
  }> = [];
  const queuedByName = new Map<string, string>();
  const duplicateLocalToPrimary = new Map<string, string>();

  for (const localW of localWallets) {
    const key = localW.name.trim().toLowerCase();
    const matchedServerId = serverByName.get(key);
    if (matchedServerId) {
      walletIdMap.set(localW.id, matchedServerId);
      continue;
    }

    const existingPrimary = queuedByName.get(key);
    if (existingPrimary) {
      duplicateLocalToPrimary.set(localW.id, existingPrimary);
      continue;
    }

    queuedByName.set(key, localW.id);
    walletsToCreate.push({
      localId: localW.id,
      name: localW.name.trim(),
      kind: localW.kind,
      initial_balance: Number(localW.initial_balance) || 0,
      is_archived: Boolean(localW.is_archived),
    });
  }

  return { walletIdMap, walletsToCreate, duplicateLocalToPrimary };
}
