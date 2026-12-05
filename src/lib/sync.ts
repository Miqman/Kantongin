import db, { generateId } from '$lib/db/dexie';
import { logger } from '$lib/logger';
import {
  MIGRATION_BATCH_SIZE,
  chunkArray,
  planBudgetMigration,
  planCategoryMigration,
  type ServerCategoryLike,
  type SyncBudgetLike,
} from './sync-helpers';
import { planWalletMigration, resolveTxType, txAbsAmount } from './wallet-helpers';
import { planRecurringMigration, type RecurringRuleLike } from './recurring';
import type { Wallet } from '$lib/types';

let migrationInFlight: Promise<number> | null = null;

async function runMigrationInternal(): Promise<number> {
  const [localTransactions, localCategories, localBudgets, localWallets, localRecurring] =
    await Promise.all([
      db.transactions.toArray(),
      db.categories.toArray(),
      db.budgets.toArray(),
      db.wallets.toArray(),
      db.recurring_rules.toArray(),
    ]);

  const hasCustomCategories = localCategories.some((c) => !c.is_default);
  const hasCustomWallets = localWallets.some(
    (w) => w.name.trim().toLowerCase() !== 'dompet utama' || Number(w.initial_balance) !== 0
  );

  if (
    localTransactions.length === 0 &&
    localBudgets.length === 0 &&
    localRecurring.length === 0 &&
    !hasCustomCategories &&
    !hasCustomWallets
  ) {
    logger.log('[Sync] Tidak ada data tamu untuk dimigrasi.');
    if (localCategories.length > 0) await db.categories.clear();
    if (localWallets.length > 0) await db.wallets.clear();
    return 0;
  }

  logger.log(
    `[Sync] Starting migration: ${localWallets.length} wallets, ${localTransactions.length} transactions, ${localCategories.length} categories, ${localBudgets.length} budgets.`
  );

  // ─── STEP 1: Fetch server wallets (lazy-creates 'Dompet Utama') & migrate ─
  const walletRes = await fetch('/api/wallets');
  if (!walletRes.ok) {
    throw new Error(`Gagal mengambil dompet server: ${walletRes.status}`);
  }
  const serverWallets: Wallet[] = await walletRes.json();
  const primaryServerWalletId = serverWallets[0]?.id;
  if (!primaryServerWalletId) {
    throw new Error('Dompet utama server tidak tersedia');
  }

  const {
    walletIdMap,
    walletsToCreate,
    duplicateLocalToPrimary: dupWallets,
  } = planWalletMigration(localWallets, serverWallets);

  // Jika 'Dompet Utama' lokal punya initial_balance non-0 sementara server masih 0, sinkronkan
  for (const localW of localWallets) {
    const matchedServerId = walletIdMap.get(localW.id);
    if (!matchedServerId) continue;
    const serverW = serverWallets.find((w) => w.id === matchedServerId);
    if (
      serverW &&
      Number(serverW.initial_balance) === 0 &&
      Number(localW.initial_balance) !== 0
    ) {
      await fetch(`/api/wallets/${matchedServerId}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ initial_balance: Number(localW.initial_balance) }),
      });
    }
  }

  for (const w of walletsToCreate) {
    const res = await fetch('/api/wallets', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: w.name,
        kind: w.kind,
        initial_balance: w.initial_balance,
        is_archived: w.is_archived,
      }),
    });
    if (!res.ok) {
      const errBody = await res.text().catch(() => '');
      throw new Error(`Gagal membuat dompet "${w.name}": ${res.status} ${errBody}`);
    }
    const created: Wallet = await res.json();
    walletIdMap.set(w.localId, created.id);
  }

  for (const [dupLocalId, primaryLocalId] of dupWallets.entries()) {
    const serverId = walletIdMap.get(primaryLocalId);
    if (serverId) walletIdMap.set(dupLocalId, serverId);
  }

  // ─── STEP 2: Fetch existing server categories (default + user custom) ─────
  const catRes = await fetch('/api/categories');
  if (!catRes.ok) {
    throw new Error(`Gagal mengambil kategori server: ${catRes.status}`);
  }
  const serverCategories: ServerCategoryLike[] = await catRes.json();

  const { categoryIdMap, customCatsToCreate, duplicateLocalToPrimary } =
    planCategoryMigration(localCategories, serverCategories);

  // ─── STEP 3: Create missing custom categories sequentially ────────────────
  const createdCatIds: string[] = [];

  for (const cat of customCatsToCreate) {
    const res = await fetch('/api/categories', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: cat.name,
        icon: cat.icon,
        color: cat.color,
        is_default: false,
      }),
    });

    if (!res.ok) {
      const errBody = await res.text().catch(() => '');
      if (createdCatIds.length > 0) {
        await Promise.allSettled(
          createdCatIds.map((id) => fetch(`/api/categories/${id}`, { method: 'DELETE' }))
        );
      }
      throw new Error(`Gagal membuat kategori "${cat.name}": ${res.status} ${errBody}`);
    }

    const newCat = await res.json();
    categoryIdMap.set(cat.localId, newCat.id as string);
    createdCatIds.push(newCat.id as string);
  }

  for (const [dupLocalId, primaryLocalId] of duplicateLocalToPrimary.entries()) {
    const serverId = categoryIdMap.get(primaryLocalId);
    if (serverId) {
      categoryIdMap.set(dupLocalId, serverId);
    }
  }

  // ─── STEP 4: Ensure stable client_id & remap wallets/categories ───────────
  const transactionsWithClientId = await Promise.all(
    localTransactions.map(async (tx) => {
      if (tx.client_id) return tx;
      const client_id = generateId();
      await db.transactions.update(tx.id, { client_id });
      return { ...tx, client_id };
    })
  );

  const transactionsToMigrate = transactionsWithClientId.map((tx) => {
    const resolvedType = resolveTxType(tx);
    const mappedWalletId = (tx.wallet_id && walletIdMap.get(tx.wallet_id)) || primaryServerWalletId;
    const mappedToWalletId =
      resolvedType === 'transfer' && tx.to_wallet_id
        ? (walletIdMap.get(tx.to_wallet_id) ?? primaryServerWalletId)
        : null;
    const mappedCategoryId =
      resolvedType === 'transfer'
        ? null
        : tx.category_id
          ? (categoryIdMap.get(tx.category_id) ?? tx.category_id)
          : null;

    return {
      client_id: tx.client_id,
      type: resolvedType,
      amount: txAbsAmount(tx),
      category_id: mappedCategoryId,
      wallet_id: mappedWalletId,
      to_wallet_id: mappedToWalletId,
      note: tx.note ?? '',
      date: tx.date.slice(0, 10),
      created_at: tx.created_at,
    };
  });

  // ─── STEP 5: Chunked idempotent upsert via /api/transactions/batch ────────
  const chunks = chunkArray(transactionsToMigrate, MIGRATION_BATCH_SIZE);
  let migratedCount = 0;

  for (let i = 0; i < chunks.length; i++) {
    const chunk = chunks[i];
    const res = await fetch('/api/transactions/batch', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ transactions: chunk }),
    });

    if (!res.ok) {
      const errBody = await res.text().catch(() => '');
      logger.error(`[Sync] Batch ${i + 1}/${chunks.length} failed:`, errBody);

      if (migratedCount === 0 && createdCatIds.length > 0) {
        logger.log(`[Sync] Rolling back ${createdCatIds.length} created categories...`);
        await Promise.allSettled(
          createdCatIds.map((id) => fetch(`/api/categories/${id}`, { method: 'DELETE' }))
        );
      }

      throw new Error(`Gagal migrasi transaksi (batch ${i + 1}/${chunks.length}): ${res.status}`);
    }

    const result = await res.json();
    migratedCount += Number(result.count ?? 0);
  }

  logger.log(
    `[Sync] Migrated ${migratedCount} new transactions across ${chunks.length} batch(es).`
  );

  // ─── STEP 6: Deduplicated budget migration ────────────────────────────────
  if (localBudgets.length > 0) {
    const bdgRes = await fetch('/api/budgets');
    if (!bdgRes.ok) {
      throw new Error(`Gagal mengambil budget server: ${bdgRes.status}`);
    }
    const serverBudgets: SyncBudgetLike[] = await bdgRes.json();
    const budgetsToCreate = planBudgetMigration(localBudgets, serverBudgets, categoryIdMap);

    for (const budget of budgetsToCreate) {
      const res = await fetch('/api/budgets', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(budget),
      });
      if (!res.ok) {
        throw new Error(`Gagal migrasi budget: ${res.status}`);
      }
    }
  }

  // ─── STEP 6b: Deduplicated recurring rules migration ──────────────────────
  if (localRecurring.length > 0) {
    const recRes = await fetch('/api/recurring');
    if (!recRes.ok) {
      throw new Error(`Gagal mengambil jadwal berulang server: ${recRes.status}`);
    }
    const serverRules: RecurringRuleLike[] = await recRes.json();
    const rulesToCreate = planRecurringMigration(
      localRecurring,
      serverRules,
      walletIdMap,
      categoryIdMap,
      primaryServerWalletId
    );

    for (const rule of rulesToCreate) {
      const res = await fetch('/api/recurring', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(rule),
      });
      if (!res.ok) {
        throw new Error(`Gagal migrasi transaksi berulang: ${res.status}`);
      }
    }
  }

  // ─── STEP 7: Clear local IndexedDB only after all steps succeed ───────────
  await Promise.all([
    db.transactions.clear(),
    db.categories.clear(),
    db.budgets.clear(),
    db.wallets.clear(),
    db.recurring_rules.clear(),
  ]);
  logger.log('[Sync] Local IndexedDB cleared.');

  return migratedCount;
}

/**
 * Memigrasikan seluruh data mode tamu (IndexedDB) ke Supabase secara idempoten.
 * Aman dipanggil berulang kali atau dari dua tab bersamaan.
 */
export function migrateGuestToCloud(): Promise<number> {
  if (migrationInFlight) return migrationInFlight;

  const execute = async (): Promise<number> => {
    if (typeof navigator !== 'undefined' && navigator.locks?.request) {
      return navigator.locks.request('dompetku_guest_migration', () => runMigrationInternal());
    }
    return runMigrationInternal();
  };

  migrationInFlight = execute().finally(() => {
    migrationInFlight = null;
  });

  return migrationInFlight;
}

export { migrateGuestToCloud as syncGuestToCloud };
