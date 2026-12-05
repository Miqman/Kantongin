import Dexie, { type EntityTable } from 'dexie';
import type { TransactionType, WalletKind } from '$lib/types';

export interface LocalWallet {
  id: string;
  user_id: string | null;
  name: string;
  kind: WalletKind;
  initial_balance: number;
  is_archived: boolean;
  created_at: string;
}

export interface LocalTransaction {
  id: string;
  user_id: string | null;
  client_id?: string;
  type: TransactionType;
  amount: number;
  category_id: string | null;
  wallet_id: string;
  to_wallet_id?: string | null;
  recurring_id?: string | null;
  recurring_date?: string | null;
  note: string;
  date: string;
  created_at: string;
}

export interface LocalRecurringRule {
  id: string;
  user_id: string | null;
  wallet_id: string;
  category_id: string;
  type: 'income' | 'expense';
  amount: number;
  note: string;
  day_of_month: number;
  next_date: string;
  is_active: boolean;
  created_at: string;
}

export interface LocalCategory {
  id: string;
  user_id: string | null;
  name: string;
  icon: string;
  color: string;
  is_default: boolean;
}

export interface LocalBudget {
  id: string;
  user_id: string | null;
  category_id: string | null;
  limit_amount: number;
  period: string;
}

const db = new Dexie('KantonginDB') as Dexie & {
  transactions: EntityTable<LocalTransaction, 'id'>;
  categories: EntityTable<LocalCategory, 'id'>;
  budgets: EntityTable<LocalBudget, 'id'>;
  wallets: EntityTable<LocalWallet, 'id'>;
  recurring_rules: EntityTable<LocalRecurringRule, 'id'>;
};

// Schema declaration — strictly backward-compatible
db.version(1).stores({
  transactions: 'id, date, category_id',
  categories: 'id, is_default',
});

db.version(2).stores({
  transactions: 'id, date, category_id',
  categories: 'id, is_default',
  budgets: 'id, period',
});

db.version(3)
  .stores({
    transactions: 'id, date, category_id, client_id',
    categories: 'id, is_default',
    budgets: 'id, period',
  })
  .upgrade(async (tx) => {
    await tx
      .table('transactions')
      .toCollection()
      .modify((item: Partial<LocalTransaction>) => {
        if (!item.client_id) {
          item.client_id = generateId();
        }
      });
  });

db.version(4)
  .stores({
    transactions: 'id, date, category_id, client_id, wallet_id, to_wallet_id, type',
    categories: 'id, is_default',
    budgets: 'id, period',
    wallets: 'id, is_archived',
  })
  .upgrade(async (tx) => {
    const walletsTable = tx.table('wallets');
    let existingWallets: LocalWallet[] = await walletsTable.toArray();
    let primaryWalletId = existingWallets[0]?.id;

    if (!primaryWalletId) {
      primaryWalletId = generateId();
      await walletsTable.add({
        id: primaryWalletId,
        user_id: null,
        name: 'Dompet Utama',
        kind: 'cash',
        initial_balance: 0,
        is_archived: false,
        created_at: new Date().toISOString(),
      });
    }

    await tx
      .table('transactions')
      .toCollection()
      .modify((item: Partial<LocalTransaction>) => {
        if (!item.type) {
          item.type = Number(item.amount ?? 0) < 0 ? 'income' : 'expense';
        }
        item.amount = Math.abs(Number(item.amount ?? 0));
        if (!item.wallet_id) {
          item.wallet_id = primaryWalletId;
        }
        if (item.to_wallet_id === undefined) {
          item.to_wallet_id = null;
        }
      });
  });

db.version(5).stores({
  transactions: 'id, date, category_id, client_id, wallet_id, to_wallet_id, type, [recurring_id+recurring_date]',
  categories: 'id, is_default',
  budgets: 'id, period',
  wallets: 'id, is_archived',
  recurring_rules: 'id, next_date, is_active',
});

export { db };
export default db;

export const generateId = (): string => {
  if (typeof crypto !== 'undefined' && crypto.randomUUID) {
    return crypto.randomUUID();
  }
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, function (c) {
    const r = (Math.random() * 16) | 0;
    const v = c === 'x' ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
};
