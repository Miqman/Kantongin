export const MIGRATION_BATCH_SIZE = 50;

export interface SyncCategoryLike {
  id: string;
  name: string;
  icon: string;
  color: string;
  is_default: boolean;
}

export interface ServerCategoryLike {
  id: string;
  name: string;
}

export interface SyncBudgetLike {
  category_id: string | null;
  limit_amount: number;
  period: string;
}

export interface CategoryMigrationPlan {
  categoryIdMap: Map<string, string>;
  customCatsToCreate: Array<{
    localId: string;
    name: string;
    icon: string;
    color: string;
  }>;
  duplicateLocalToPrimary: Map<string, string>;
}

/**
 * Memecah array menjadi potongan berukuran maksimal `size`.
 */
export function chunkArray<T>(items: T[], size: number = MIGRATION_BATCH_SIZE): T[][] {
  if (!Number.isInteger(size) || size < 1) {
    throw new Error('Chunk size harus >= 1');
  }
  const chunks: T[][] = [];
  for (let i = 0; i < items.length; i += size) {
    chunks.push(items.slice(i, i + size));
  }
  return chunks;
}

/**
 * Menyusun rencana migrasi kategori lokal agar tidak menduplikasi kategori bawaan
 * maupun kategori kustom yang sudah ada di server atau duplikat di lokal.
 */
export function planCategoryMigration(
  localCategories: SyncCategoryLike[],
  serverCategories: ServerCategoryLike[]
): CategoryMigrationPlan {
  const serverByName = new Map<string, string>();
  for (const cat of serverCategories) {
    const key = cat.name.trim().toLowerCase();
    if (key && !serverByName.has(key)) {
      serverByName.set(key, cat.id);
    }
  }

  const categoryIdMap = new Map<string, string>();
  const customCatsToCreate: CategoryMigrationPlan['customCatsToCreate'] = [];
  const queuedByName = new Map<string, string>(); // normalizedName -> primary localId
  const duplicateLocalToPrimary = new Map<string, string>();
  const fallbackServerId = serverCategories[0]?.id;

  for (const localCat of localCategories) {
    const key = localCat.name.trim().toLowerCase();
    const matchedServerId = serverByName.get(key);
    if (matchedServerId) {
      categoryIdMap.set(localCat.id, matchedServerId);
      continue;
    }

    if (localCat.is_default) {
      if (fallbackServerId) {
        categoryIdMap.set(localCat.id, fallbackServerId);
      }
      continue;
    }

    const existingPrimaryLocalId = queuedByName.get(key);
    if (existingPrimaryLocalId) {
      duplicateLocalToPrimary.set(localCat.id, existingPrimaryLocalId);
      continue;
    }

    queuedByName.set(key, localCat.id);
    customCatsToCreate.push({
      localId: localCat.id,
      name: localCat.name.trim(),
      icon: localCat.icon,
      color: localCat.color,
    });
  }

  return { categoryIdMap, customCatsToCreate, duplicateLocalToPrimary };
}

/**
 * Menyaring budget lokal agar tidak membuat duplikat untuk kombinasi
 * `(category_id ?? 'GLOBAL', period)` yang sudah ada di server.
 */
export function planBudgetMigration(
  localBudgets: SyncBudgetLike[],
  serverBudgets: SyncBudgetLike[],
  categoryIdMap: Map<string, string>
): SyncBudgetLike[] {
  const existingKeys = new Set<string>(
    serverBudgets.map((b) => `${b.category_id ?? 'GLOBAL'}::${b.period}`)
  );

  const toCreate: SyncBudgetLike[] = [];
  for (const b of localBudgets) {
    const remappedCategoryId = b.category_id
      ? (categoryIdMap.get(b.category_id) ?? b.category_id)
      : null;
    const key = `${remappedCategoryId ?? 'GLOBAL'}::${b.period}`;
    if (existingKeys.has(key)) continue;

    existingKeys.add(key);
    toCreate.push({
      limit_amount: b.limit_amount,
      period: b.period,
      category_id: remappedCategoryId,
    });
  }

  return toCreate;
}
