import db, { generateId } from '$lib/db/dexie';
import { logger } from '$lib/logger';
import { migrateGuestToCloud } from '$lib/sync';
import { computeWalletBalances, resolveTxType, txAbsAmount } from '$lib/wallet-helpers';
import {
  computeNextRecurringDate,
  getDueRecurringRules,
  getLocalTodayISO,
} from '$lib/recurring';
import type {
  AppUser,
  Transaction,
  Budget,
  Category,
  Wallet,
  RecurringRule,
  TransactionInput,
  CategoryInput,
  WalletInput,
  RecurringRuleInput,
  BudgetPeriod,
} from '$lib/types';

const DEFAULT_CATEGORIES: CategoryInput[] = [
  { name: 'Makan & Minum', icon: 'restaurant', color: '#ff9800' },
  { name: 'Transportasi', icon: 'directions_car', color: '#2196f3' },
  { name: 'Belanja', icon: 'shopping_cart', color: '#e91e63' },
  { name: 'Tagihan', icon: 'receipt', color: '#f44336' },
  { name: 'Hiburan', icon: 'movie', color: '#9c27b0' },
  { name: 'Gaji', icon: 'payments', color: '#4caf50' },
];

const getInitialPaydayDate = (): number => {
  if (typeof window !== 'undefined') {
    const val = localStorage.getItem('payday_date');
    if (val && !isNaN(Number(val))) return Math.max(1, Math.min(31, Number(val)));
  }
  return 27;
};

let fetchDataInFlight: Promise<void> | null = null;
let fetchCatsInFlight: Promise<void> | null = null;
let fetchWalletsInFlight: Promise<void> | null = null;
let fetchRecurringInFlight: Promise<void> | null = null;
const recurringActionInFlight = new Set<string>();
let globalInitialized = false;

class AppStore {
  // ── Svelte 5 Runes State ──────────────────────────────────────────────────
  transactions = $state<Transaction[]>([]);
  budgets = $state<Budget[]>([]);
  categories = $state<Category[]>([]);
  wallets = $state<Wallet[]>([]);
  recurringRules = $state<RecurringRule[]>([]);
  cycleCategorySpend = $state<Record<string, number>>({});
  isLoading = $state(true);
  isSyncing = $state(false);
  isLoadingMore = $state(false);
  hasMore = $state(false);
  nextCursor = $state<string | null>(null);
  error = $state<string | null>(null);
  user = $state<AppUser | null>(null);
  lastFetchedAt = $state<number | null>(null);
  paydayDate = $state<number>(getInitialPaydayDate());

  // ── Derived State ─────────────────────────────────────────────────────────
  isGuest = $derived(this.user === null);
  categoryMap = $derived(new Map(this.categories.map((c) => [c.id, c])));
  walletMap = $derived(new Map(this.wallets.map((w) => [w.id, w])));
  activeWallets = $derived(this.wallets.filter((w) => !w.is_archived));
  primaryWalletId = $derived(this.activeWallets[0]?.id ?? this.wallets[0]?.id ?? '');
  dueRecurringRules = $derived(getDueRecurringRules(this.recurringRules, getLocalTodayISO()));

  // ── Auth & Initialization ─────────────────────────────────────────────────
  async checkAuth(): Promise<AppUser | null> {
    try {
      const res = await fetch('/api/auth/session');
      if (res.ok) {
        const data = await res.json();
        const activeUser: AppUser | null = data.user ?? null;
        this.setUser(activeUser);

        if (activeUser?.user_metadata?.payday_date) {
          const payday = Math.max(
            1,
            Math.min(31, Number(activeUser.user_metadata.payday_date) || 27)
          );
          this.paydayDate = payday;
          if (typeof window !== 'undefined') {
            localStorage.setItem('payday_date', String(payday));
          }
        }
        return activeUser;
      }
    } catch (err) {
      logger.error('[AppStore] checkAuth failed:', err);
    }
    return null;
  }

  async init(userFromPageData?: AppUser | null) {
    if (userFromPageData !== undefined) {
      this.setUser(userFromPageData);
    } else {
      await this.checkAuth();
    }

    if (!globalInitialized) {
      globalInitialized = true;

      if (this.user) {
        try {
          const [txCount, bdgCount, catCount, walletCount, recCount] = await Promise.all([
            db.transactions.count(),
            db.budgets.count(),
            db.categories.count(),
            db.wallets.count(),
            db.recurring_rules.count(),
          ]);
          if (txCount > 0 || bdgCount > 0 || catCount > 0 || walletCount > 0 || recCount > 0) {
            logger.log('[AppStore Migration] Checking guest data for migration...');
            await migrateGuestToCloud();
          }
        } catch (err) {
          logger.error('[AppStore Migration] Error:', err);
        }
      }

      await Promise.all([
        this.fetchCategories(true),
        this.fetchWallets(true),
        this.fetchRecurringRules(true),
      ]);
      await this.fetchData({ force: true });
    }
  }

  setUser(user: AppUser | null) {
    this.user = user;
  }

  // ── Wallets ───────────────────────────────────────────────────────────────
  async fetchWallets(force = false): Promise<void> {
    if (fetchWalletsInFlight) return fetchWalletsInFlight;
    if (!force && this.wallets.length > 0) return;

    fetchWalletsInFlight = (async () => {
      try {
        if (this.user) {
          const res = await fetch('/api/wallets');
          if (!res.ok) throw new Error('Gagal mengambil dompet');
          const data: Wallet[] = await res.json();
          this.wallets = Array.isArray(data) ? data : [];
        } else {
          let localWallets = await db.wallets.toArray();
          if (localWallets.length === 0) {
            const defaultWallet = {
              id: generateId(),
              user_id: null,
              name: 'Dompet Utama',
              kind: 'cash' as const,
              initial_balance: 0,
              is_archived: false,
              created_at: new Date().toISOString(),
            };
            await db.wallets.add(defaultWallet);
            localWallets = [defaultWallet];
          }
          const localTxs = await db.transactions.toArray();
          const withBalances = computeWalletBalances(localWallets, localTxs);
          withBalances.sort((a, b) => {
            if (a.is_archived !== b.is_archived) return a.is_archived ? 1 : -1;
            return a.created_at.localeCompare(b.created_at);
          });
          this.wallets = withBalances;
        }
      } catch (err) {
        logger.error('[AppStore] Fetch Wallets Error:', err);
      } finally {
        fetchWalletsInFlight = null;
      }
    })();

    return fetchWalletsInFlight;
  }

  async addWallet(data: WalletInput): Promise<Wallet> {
    try {
      if (this.user) {
        const res = await fetch('/api/wallets', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            name: data.name.trim(),
            kind: data.kind,
            initial_balance: Number(data.initial_balance ?? 0),
            is_archived: Boolean(data.is_archived ?? false),
          }),
        });
        if (!res.ok) {
          const errBody = await res.json().catch(() => ({}));
          throw new Error(errBody?.error ?? 'Gagal menambah dompet');
        }
        const saved: Wallet = await res.json();
        await this.fetchWallets(true);
        return saved;
      } else {
        const newWallet = {
          id: generateId(),
          user_id: null,
          name: data.name.trim(),
          kind: data.kind,
          initial_balance: Number(data.initial_balance ?? 0),
          is_archived: Boolean(data.is_archived ?? false),
          created_at: new Date().toISOString(),
        };
        await db.wallets.add(newWallet);
        await this.fetchWallets(true);
        return { ...newWallet, balance: newWallet.initial_balance };
      }
    } catch (err) {
      logger.error('[AppStore] Add Wallet Error:', err);
      throw err;
    }
  }

  async updateWallet(id: string, data: Partial<WalletInput>): Promise<void> {
    try {
      if (this.user) {
        const res = await fetch(`/api/wallets/${id}`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(data),
        });
        if (!res.ok) {
          const errBody = await res.json().catch(() => ({}));
          throw new Error(errBody?.error ?? 'Gagal memperbarui dompet');
        }
      } else {
        if (data.is_archived === true) {
          const otherActive = this.wallets.filter((w) => !w.is_archived && w.id !== id);
          if (otherActive.length === 0) {
            throw new Error('Minimal harus ada satu dompet aktif');
          }
        }
        await db.wallets.update(id, {
          ...(data.name !== undefined ? { name: data.name.trim() } : {}),
          ...(data.kind !== undefined ? { kind: data.kind } : {}),
          ...(data.initial_balance !== undefined
            ? { initial_balance: Number(data.initial_balance) }
            : {}),
          ...(data.is_archived !== undefined ? { is_archived: data.is_archived } : {}),
        });
      }
      await this.fetchWallets(true);
    } catch (err) {
      logger.error('[AppStore] Update Wallet Error:', err);
      throw err;
    }
  }

  async deleteWallet(id: string): Promise<{ archived?: boolean; deleted?: boolean }> {
    try {
      if (this.user) {
        const res = await fetch(`/api/wallets/${id}`, { method: 'DELETE' });
        const json = await res.json().catch(() => ({}));
        if (!res.ok) {
          throw new Error(json?.error ?? 'Gagal menghapus dompet');
        }
        await this.fetchWallets(true);
        return json;
      } else {
        const otherActive = this.wallets.filter((w) => !w.is_archived && w.id !== id);
        if (otherActive.length === 0) {
          throw new Error('Minimal harus ada satu dompet aktif');
        }
        const localTxs = await db.transactions.toArray();
        const used = localTxs.some((t) => t.wallet_id === id || t.to_wallet_id === id);
        if (used) {
          await db.wallets.update(id, { is_archived: true });
          await this.fetchWallets(true);
          return { archived: true };
        }
        await db.wallets.delete(id);
        await this.fetchWallets(true);
        return { deleted: true };
      }
    } catch (err) {
      logger.error('[AppStore] Delete Wallet Error:', err);
      throw err;
    }
  }

  // ── Read: Data Fetching with Non-blocking Background Support ───────────────
  async fetchData(options?: { background?: boolean; force?: boolean }): Promise<void> {
    const background = options?.background ?? false;
    const force = options?.force ?? false;

    if (fetchDataInFlight) return fetchDataInFlight;

    if (!force && this.lastFetchedAt && Date.now() - this.lastFetchedAt < 30_000) {
      return;
    }

    fetchDataInFlight = (async () => {
      if (background) {
        this.isSyncing = true;
      } else {
        this.isLoading = true;
      }
      this.error = null;

      try {
        if (this.user) {
          const [txRes, bdgRes] = await Promise.all([
            fetch('/api/transactions'),
            fetch('/api/budgets'),
            this.fetchWallets(true),
            this.fetchRecurringRules(true),
          ]);

          const txJson = await txRes.json();
          const bdgData: Budget[] = await bdgRes.json();

          const rawTx: Transaction[] = Array.isArray(txJson)
            ? txJson
            : (txJson.data ?? []);
          const txData: Transaction[] = rawTx.map((tx) => ({
            ...tx,
            type: resolveTxType(tx),
            amount: txAbsAmount(tx),
          }));
          const nextCursor: string | null = txJson.nextCursor ?? null;
          const hasMore: boolean = txJson.hasMore ?? false;

          this.transactions = txData;
          this.budgets = Array.isArray(bdgData) ? bdgData : [];
          this.nextCursor = nextCursor;
          this.hasMore = hasMore;
          this.lastFetchedAt = Date.now();
        } else {
          await Promise.all([this.fetchWallets(true), this.fetchRecurringRules(true)]);
          const [txData, catData, bdgData] = await Promise.all([
            db.transactions.orderBy('date').reverse().toArray(),
            db.categories.toArray(),
            db.budgets.toArray(),
          ]);
          const catMap = new Map(catData.map((c) => [c.id, c as Category]));

          const txWithCategories: Transaction[] = txData.map((tx) => ({
            ...tx,
            type: resolveTxType(tx),
            amount: txAbsAmount(tx),
            wallet_id: tx.wallet_id || this.primaryWalletId,
            to_wallet_id: tx.to_wallet_id ?? null,
            category: tx.category_id ? (catMap.get(tx.category_id) ?? null) : null,
          }));

          this.transactions = txWithCategories;
          this.budgets = bdgData as Budget[];
          this.hasMore = false;
          this.nextCursor = null;
          this.lastFetchedAt = Date.now();
        }
      } catch (err) {
        logger.error('[AppStore] Fetch Error:', err);
        this.error = 'Gagal mengambil data';
      } finally {
        this.isLoading = false;
        this.isSyncing = false;
        fetchDataInFlight = null;
      }
    })();

    return fetchDataInFlight;
  }

  async loadMoreTransactions(): Promise<void> {
    if (!this.user || this.isLoadingMore || !this.hasMore || !this.nextCursor) return;

    this.isLoadingMore = true;
    try {
      const res = await fetch(`/api/transactions?cursor=${encodeURIComponent(this.nextCursor)}`);
      const json = await res.json();
      const newItems: Transaction[] = (json.data ?? []).map((tx: Transaction) => ({
        ...tx,
        type: resolveTxType(tx),
        amount: txAbsAmount(tx),
      }));

      const existingIds = new Set(this.transactions.map((t) => t.id));
      const dedupedNewItems = newItems.filter((t) => !existingIds.has(t.id));

      this.transactions = [...this.transactions, ...dedupedNewItems];
      this.nextCursor = json.nextCursor ?? null;
      this.hasMore = json.hasMore ?? false;
    } catch (err) {
      logger.error('[AppStore] Load More Error:', err);
    } finally {
      this.isLoadingMore = false;
    }
  }

  async fetchCategories(force = false): Promise<void> {
    if (fetchCatsInFlight) return fetchCatsInFlight;
    if (!force && this.categories.length > 0) return;

    fetchCatsInFlight = (async () => {
      try {
        if (this.user) {
          const res = await fetch('/api/categories');
          const data: Category[] = await res.json();
          this.categories = Array.isArray(data) ? data : [];
        } else {
          let cats = await db.categories.toArray();
          if (cats.length === 0) {
            const seedData = DEFAULT_CATEGORIES.map((c) => ({
              id: generateId(),
              user_id: null,
              name: c.name,
              icon: c.icon,
              color: c.color,
              is_default: true,
            }));
            await db.categories.bulkAdd(seedData);
            cats = await db.categories.toArray();
          }
          this.categories = cats as Category[];
        }
      } catch (err) {
        logger.error('[AppStore] Fetch Categories Error:', err);
      } finally {
        fetchCatsInFlight = null;
      }
    })();

    return fetchCatsInFlight;
  }

  // ── Transactions: Optimistic Mutation Actions ─────────────────────────────
  async addTransaction(data: TransactionInput): Promise<Transaction> {
    const catMap = this.categoryMap;
    const normalizedType = data.type;
    const normalizedAmount = Math.abs(Number(data.amount));
    const walletId = data.wallet_id || this.primaryWalletId;
    const toWalletId = normalizedType === 'transfer' ? (data.to_wallet_id ?? null) : null;
    const categoryId = normalizedType === 'transfer' ? null : data.category_id;

    if (this.user) {
      const tempId = `temp_${Date.now()}`;
      const optimisticTx: Transaction = {
        id: tempId,
        user_id: this.user.id,
        type: normalizedType,
        amount: normalizedAmount,
        category_id: categoryId,
        category: categoryId ? (catMap.get(categoryId) ?? null) : null,
        wallet_id: walletId,
        to_wallet_id: toWalletId,
        note: data.note ?? '',
        date: data.date,
        created_at: new Date().toISOString(),
      };

      this.transactions = [optimisticTx, ...this.transactions];

      try {
        const res = await fetch('/api/transactions', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            type: normalizedType,
            amount: normalizedAmount,
            category_id: categoryId,
            wallet_id: walletId,
            to_wallet_id: toWalletId,
            note: data.note ?? '',
            date: data.date,
            ...(data.client_id ? { client_id: data.client_id } : {}),
          }),
        });

        if (!res.ok) {
          const errBody = await res.json().catch(() => ({}));
          throw new Error(errBody?.error ?? 'Gagal menambah transaksi');
        }
        const saved: Transaction = await res.json();

        this.transactions = this.transactions.map((tx) => (tx.id === tempId ? saved : tx));
        this.lastFetchedAt = Date.now();
        await this.fetchWallets(true);
        return saved;
      } catch (err) {
        this.transactions = this.transactions.filter((tx) => tx.id !== tempId);
        logger.error('[AppStore] Add Transaction Error:', err);
        throw err;
      }
    } else {
      const clientId = data.client_id ?? generateId();
      const newTx: Transaction = {
        id: generateId(),
        user_id: null,
        client_id: clientId,
        type: normalizedType,
        amount: normalizedAmount,
        category_id: categoryId,
        category: categoryId ? (catMap.get(categoryId) ?? null) : null,
        wallet_id: walletId,
        to_wallet_id: toWalletId,
        note: data.note ?? '',
        date: data.date,
        created_at: new Date().toISOString(),
      };

      await db.transactions.add({
        id: newTx.id,
        user_id: null,
        client_id: clientId,
        type: newTx.type,
        amount: newTx.amount,
        category_id: newTx.category_id,
        wallet_id: newTx.wallet_id,
        to_wallet_id: newTx.to_wallet_id,
        note: newTx.note,
        date: newTx.date,
        created_at: newTx.created_at,
      });

      this.transactions = [newTx, ...this.transactions];
      await this.fetchWallets(true);
      return newTx;
    }
  }

  async updateTransaction(id: string, data: TransactionInput): Promise<void> {
    const catMap = this.categoryMap;
    const normalizedType = data.type;
    const normalizedAmount = Math.abs(Number(data.amount));
    const walletId = data.wallet_id || this.primaryWalletId;
    const toWalletId = normalizedType === 'transfer' ? (data.to_wallet_id ?? null) : null;
    const categoryId = normalizedType === 'transfer' ? null : data.category_id;

    const payload = {
      type: normalizedType,
      amount: normalizedAmount,
      category_id: categoryId,
      wallet_id: walletId,
      to_wallet_id: toWalletId,
      note: data.note ?? '',
      date: data.date,
    };

    if (this.user) {
      const prevTransactions = this.transactions;

      this.transactions = this.transactions.map((tx) =>
        tx.id === id
          ? {
              ...tx,
              ...payload,
              category: categoryId ? (catMap.get(categoryId) ?? tx.category) : null,
            }
          : tx
      );

      try {
        const res = await fetch(`/api/transactions/${id}`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        });

        if (!res.ok) throw new Error('Gagal update transaksi');
        const saved: Transaction = await res.json();

        this.transactions = this.transactions.map((tx) => (tx.id === id ? saved : tx));
        await this.fetchWallets(true);
      } catch (err) {
        this.transactions = prevTransactions;
        logger.error('[AppStore] Update Transaction Error:', err);
        throw err;
      }
    } else {
      await db.transactions.update(id, payload);
      await this.fetchData({ force: true, background: true });
    }
  }

  async deleteTransaction(id: string): Promise<void> {
    if (this.user) {
      const prevTransactions = this.transactions;
      this.transactions = this.transactions.filter((tx) => tx.id !== id);

      try {
        const res = await fetch(`/api/transactions/${id}`, { method: 'DELETE' });
        if (!res.ok) throw new Error('Gagal menghapus transaksi');
        await this.fetchWallets(true);
      } catch (err) {
        this.transactions = prevTransactions;
        logger.error('[AppStore] Delete Transaction Error:', err);
        throw err;
      }
    } else {
      await db.transactions.delete(id);
      this.transactions = this.transactions.filter((tx) => tx.id !== id);
      await this.fetchWallets(true);
    }
  }

  async addTransactionsBulk(data: TransactionInput[]): Promise<void> {
    if (data.length === 0) return;
    const catMap = this.categoryMap;

    const normalized = data.map((item) => {
      const type = item.type;
      return {
        type,
        amount: Math.abs(Number(item.amount)),
        category_id: type === 'transfer' ? null : item.category_id,
        wallet_id: item.wallet_id || this.primaryWalletId,
        to_wallet_id: type === 'transfer' ? (item.to_wallet_id ?? null) : null,
        note: item.note ?? '',
        date: item.date,
        client_id: item.client_id ?? generateId(),
      };
    });

    if (this.user) {
      const now = Date.now();
      const tempTxs: Transaction[] = normalized.map((item, idx) => ({
        id: `temp_bulk_${now}_${idx}`,
        user_id: this.user!.id,
        client_id: item.client_id,
        type: item.type,
        amount: item.amount,
        category_id: item.category_id,
        category: item.category_id ? (catMap.get(item.category_id) ?? null) : null,
        wallet_id: item.wallet_id,
        to_wallet_id: item.to_wallet_id,
        note: item.note,
        date: item.date,
        created_at: new Date().toISOString(),
      }));
      const tempIds = new Set(tempTxs.map((t) => t.id));

      this.transactions = [...tempTxs, ...this.transactions];

      try {
        const res = await fetch('/api/transactions/batch', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ transactions: normalized }),
        });

        if (!res.ok) {
          const errBody = await res.json().catch(() => ({}));
          throw new Error(errBody?.error ?? 'Gagal menyimpan transaksi bulk');
        }

        await this.fetchData({ force: true, background: true });
      } catch (err) {
        this.transactions = this.transactions.filter((t) => !tempIds.has(t.id));
        logger.error('[AppStore] Add Transactions Bulk Error:', err);
        throw err;
      }
    } else {
      const now = new Date().toISOString();
      const newTxs = normalized.map((item) => ({
        id: generateId(),
        user_id: null,
        client_id: item.client_id,
        type: item.type,
        amount: item.amount,
        category_id: item.category_id,
        wallet_id: item.wallet_id,
        to_wallet_id: item.to_wallet_id,
        note: item.note,
        date: item.date,
        created_at: now,
      }));

      await db.transactions.bulkAdd(newTxs);
      await this.fetchData({ force: true, background: true });
    }
  }

  // ── Budgets ───────────────────────────────────────────────────────────────
  async setBudget(
    limitAmount: number,
    period: BudgetPeriod = 'monthly',
    categoryId: string | null = null
  ): Promise<void> {
    const targetCategoryId = categoryId ?? null;
    const existing = this.budgets.find(
      (b) => b.period === period && (b.category_id ?? null) === targetCategoryId
    );

    try {
      if (this.user) {
        if (existing) {
          const res = await fetch('/api/budgets', {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              id: existing.id,
              limit_amount: limitAmount,
              period,
              category_id: targetCategoryId,
            }),
          });
          if (!res.ok) throw new Error('Gagal update budget');
        } else {
          const res = await fetch('/api/budgets', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              limit_amount: limitAmount,
              period,
              category_id: targetCategoryId,
            }),
          });
          if (!res.ok) throw new Error('Gagal simpan budget');
        }
      } else {
        if (existing) {
          await db.budgets.update(existing.id, { limit_amount: limitAmount });
        } else {
          await db.budgets.add({
            id: generateId(),
            user_id: null,
            category_id: targetCategoryId,
            limit_amount: limitAmount,
            period,
          });
        }
      }
      await this.fetchData({ force: true, background: true });
    } catch (err) {
      logger.error('[AppStore] Set Budget Error:', err);
      throw err;
    }
  }

  async deleteBudget(id: string): Promise<void> {
    try {
      if (this.user) {
        const res = await fetch(`/api/budgets?id=${encodeURIComponent(id)}`, { method: 'DELETE' });
        if (!res.ok) throw new Error('Gagal hapus budget');
      } else {
        await db.budgets.delete(id);
      }
      await this.fetchData({ force: true, background: true });
    } catch (err) {
      logger.error('[AppStore] Delete Budget Error:', err);
      throw err;
    }
  }

  // ── Categories ────────────────────────────────────────────────────────────
  async addCategory(data: CategoryInput): Promise<void> {
    try {
      if (this.user) {
        const res = await fetch('/api/categories', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(data),
        });
        if (!res.ok) throw new Error('Gagal menambah kategori');
      } else {
        await db.categories.add({
          id: generateId(),
          user_id: null,
          name: data.name,
          icon: data.icon,
          color: data.color,
          is_default: false,
        });
      }
      await this.fetchCategories(true);
    } catch (err) {
      logger.error('[AppStore] Add Category Error:', err);
      throw err;
    }
  }

  async deleteCategory(id: string): Promise<void> {
    try {
      if (this.user) {
        const res = await fetch(`/api/categories/${id}`, { method: 'DELETE' });
        if (!res.ok) throw new Error('Gagal menghapus kategori');
      } else {
        await db.categories.delete(id);
        // Cascade delete budget terkait kategori ini di mode tamu
        await db.budgets.filter((b) => b.category_id === id).delete();
      }
      this.budgets = this.budgets.filter((b) => b.category_id !== id);
      await this.fetchCategories(true);
    } catch (err) {
      logger.error('[AppStore] Delete Category Error:', err);
      throw err;
    }
  }

  async updateCategory(id: string, data: Partial<CategoryInput>): Promise<void> {
    try {
      if (this.user) {
        const res = await fetch(`/api/categories/${id}`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(data),
        });
        if (!res.ok) throw new Error('Gagal update kategori');
      } else {
        await db.categories.update(id, data);
      }
      await this.fetchCategories(true);
    } catch (err) {
      logger.error('[AppStore] Update Category Error:', err);
      throw err;
    }
  }

  // ── Recurring Rules ───────────────────────────────────────────────────────
  async fetchRecurringRules(force = false): Promise<void> {
    if (fetchRecurringInFlight) return fetchRecurringInFlight;
    if (!force && this.recurringRules.length > 0) return;

    fetchRecurringInFlight = (async () => {
      try {
        if (this.user) {
          const res = await fetch('/api/recurring');
          if (!res.ok) throw new Error('Gagal mengambil transaksi berulang');
          const data: RecurringRule[] = await res.json();
          this.recurringRules = Array.isArray(data) ? data : [];
        } else {
          const [rules, cats] = await Promise.all([
            db.recurring_rules.toArray(),
            db.categories.toArray(),
          ]);
          const catMap = new Map(cats.map((c) => [c.id, c as Category]));
          this.recurringRules = rules
            .map((r) => ({
              ...r,
              category: catMap.get(r.category_id) ?? null,
            }))
            .sort((a, b) => {
              if (a.is_active !== b.is_active) return a.is_active ? -1 : 1;
              return a.next_date.localeCompare(b.next_date);
            });
        }
      } catch (err) {
        logger.error('[AppStore] Fetch Recurring Error:', err);
      } finally {
        fetchRecurringInFlight = null;
      }
    })();

    return fetchRecurringInFlight;
  }

  async addRecurringRule(data: RecurringRuleInput): Promise<void> {
    try {
      if (this.user) {
        const res = await fetch('/api/recurring', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            ...data,
            amount: Math.abs(Number(data.amount)),
            note: data.note ?? '',
            is_active: data.is_active ?? true,
          }),
        });
        if (!res.ok) {
          const errBody = await res.json().catch(() => ({}));
          throw new Error(errBody?.error ?? 'Gagal menambah jadwal berulang');
        }
      } else {
        await db.recurring_rules.add({
          id: generateId(),
          user_id: null,
          wallet_id: data.wallet_id || this.primaryWalletId,
          category_id: data.category_id,
          type: data.type,
          amount: Math.abs(Number(data.amount)),
          note: data.note ?? '',
          day_of_month: data.day_of_month,
          next_date: data.next_date.slice(0, 10),
          is_active: data.is_active ?? true,
          created_at: new Date().toISOString(),
        });
      }
      await this.fetchRecurringRules(true);
    } catch (err) {
      logger.error('[AppStore] Add Recurring Error:', err);
      throw err;
    }
  }

  async updateRecurringRule(id: string, data: Partial<RecurringRuleInput>): Promise<void> {
    try {
      if (this.user) {
        const res = await fetch(`/api/recurring/${id}`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(data),
        });
        if (!res.ok) {
          const errBody = await res.json().catch(() => ({}));
          throw new Error(errBody?.error ?? 'Gagal memperbarui jadwal berulang');
        }
      } else {
        await db.recurring_rules.update(id, {
          ...(data.wallet_id !== undefined ? { wallet_id: data.wallet_id } : {}),
          ...(data.category_id !== undefined ? { category_id: data.category_id } : {}),
          ...(data.type !== undefined ? { type: data.type } : {}),
          ...(data.amount !== undefined ? { amount: Math.abs(Number(data.amount)) } : {}),
          ...(data.note !== undefined ? { note: data.note } : {}),
          ...(data.day_of_month !== undefined ? { day_of_month: data.day_of_month } : {}),
          ...(data.next_date !== undefined ? { next_date: data.next_date.slice(0, 10) } : {}),
          ...(data.is_active !== undefined ? { is_active: data.is_active } : {}),
        });
      }
      await this.fetchRecurringRules(true);
    } catch (err) {
      logger.error('[AppStore] Update Recurring Error:', err);
      throw err;
    }
  }

  async deleteRecurringRule(id: string): Promise<void> {
    try {
      if (this.user) {
        const res = await fetch(`/api/recurring/${id}`, { method: 'DELETE' });
        if (!res.ok) throw new Error('Gagal menghapus jadwal berulang');
      } else {
        await db.recurring_rules.delete(id);
      }
      await this.fetchRecurringRules(true);
    } catch (err) {
      logger.error('[AppStore] Delete Recurring Error:', err);
      throw err;
    }
  }

  async confirmRecurringRule(rule: RecurringRule): Promise<boolean> {
    const key = `${rule.id}::${rule.next_date}`;
    if (recurringActionInFlight.has(key)) return false;
    recurringActionInFlight.add(key);

    try {
      const periodDate = rule.next_date.slice(0, 10);
      if (this.user) {
        const res = await fetch(`/api/recurring/${rule.id}/confirm`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ expected_next_date: periodDate }),
        });
        if (!res.ok) {
          const errBody = await res.json().catch(() => ({}));
          throw new Error(errBody?.error ?? 'Gagal mencatat jadwal berulang');
        }
        await this.fetchData({ force: true, background: true });
        return true;
      } else {
        const existingCount = await db.transactions
          .where('[recurring_id+recurring_date]')
          .equals([rule.id, periodDate])
          .count();

        if (existingCount === 0) {
          await db.transactions.add({
            id: generateId(),
            user_id: null,
            client_id: generateId(),
            type: rule.type,
            amount: Math.abs(Number(rule.amount)),
            category_id: rule.category_id,
            wallet_id: rule.wallet_id || this.primaryWalletId,
            to_wallet_id: null,
            recurring_id: rule.id,
            recurring_date: periodDate,
            note: rule.note ?? '',
            date: periodDate,
            created_at: new Date().toISOString(),
          });
        }

        const nextDate = computeNextRecurringDate(periodDate, rule.day_of_month);
        await db.recurring_rules.update(rule.id, { next_date: nextDate });
        await this.fetchData({ force: true, background: true });
        return true;
      }
    } catch (err) {
      logger.error('[AppStore] Confirm Recurring Error:', err);
      throw err;
    } finally {
      recurringActionInFlight.delete(key);
    }
  }

  async skipRecurringRule(rule: RecurringRule): Promise<boolean> {
    const key = `${rule.id}::${rule.next_date}`;
    if (recurringActionInFlight.has(key)) return false;
    recurringActionInFlight.add(key);

    try {
      const periodDate = rule.next_date.slice(0, 10);
      if (this.user) {
        const res = await fetch(`/api/recurring/${rule.id}/skip`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ expected_next_date: periodDate }),
        });
        if (!res.ok) {
          const errBody = await res.json().catch(() => ({}));
          throw new Error(errBody?.error ?? 'Gagal melewati jadwal berulang');
        }
        await this.fetchRecurringRules(true);
        return true;
      } else {
        const nextDate = computeNextRecurringDate(periodDate, rule.day_of_month);
        await db.recurring_rules.update(rule.id, { next_date: nextDate });
        await this.fetchRecurringRules(true);
        return true;
      }
    } catch (err) {
      logger.error('[AppStore] Skip Recurring Error:', err);
      throw err;
    } finally {
      recurringActionInFlight.delete(key);
    }
  }

  // ── Profile & Settings ────────────────────────────────────────────────────
  async updateProfile(data: { full_name?: string; avatar_url?: string; payday_date?: number }): Promise<void> {
    if (!this.user) return;

    const prevUser = this.user;
    this.user = {
      ...this.user,
      user_metadata: {
        ...this.user.user_metadata,
        ...data,
      },
    };

    try {
      const res = await fetch('/api/profile', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(data),
      });

      if (!res.ok) throw new Error('Gagal update profil');
      const json = await res.json();
      if (json.user?.user_metadata) {
        this.user = {
          ...this.user,
          user_metadata: json.user.user_metadata,
        };
      }
    } catch (err) {
      this.user = prevUser;
      logger.error('[AppStore] Update Profile Error:', err);
      throw err;
    }
  }

  async setPaydayDate(date: number): Promise<void> {
    const valid = Math.max(1, Math.min(31, Math.floor(date)));
    this.paydayDate = valid;
    if (typeof window !== 'undefined') {
      localStorage.setItem('payday_date', String(valid));
    }
    if (this.user) {
      await this.updateProfile({ payday_date: valid });
    }
  }
}

export const appStore = new AppStore();
