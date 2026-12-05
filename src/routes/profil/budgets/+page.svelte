<script lang="ts">
  import { appStore } from '$lib/stores/app.svelte';
  import { toast } from '$lib/stores/toast.svelte';
  import { getCycleBounds } from '$lib/cycle';
  import { formatNumber } from '$lib/utils';
  import {
    checkCategoryBudgetTotalWarning,
    computeCategoryBudgetProgress,
    computeCategorySpendMap,
    type BudgetStatus,
    type CategoryBudgetProgress,
  } from '$lib/budget-helpers';
  import db from '$lib/db/dexie';
  import TopAppBar from '$lib/components/common/TopAppBar.svelte';
  import BottomNavBar from '$lib/components/common/BottomNavBar.svelte';
  import ConfirmDialog from '$lib/components/common/ConfirmDialog.svelte';

  let categorySpend = $state<Record<string, number>>({});
  let loadingSpend = $state(true);

  let isModalOpen = $state(false);
  let editingTarget = $state<'GLOBAL' | string>('GLOBAL'); // 'GLOBAL' or categoryId
  let amountInput = $state('');
  let isSaving = $state(false);
  let deleteTarget = $state<{ id: string; label: string } | null>(null);

  const cycle = $derived(getCycleBounds(new Date(), appStore.paydayDate));

  const totalBudgetObj = $derived(
    appStore.budgets.find((b) => b.period === 'monthly' && !b.category_id) ?? null
  );

  const progressList = $derived(
    computeCategoryBudgetProgress(appStore.budgets, categorySpend, appStore.categories)
  );

  const warningInfo = $derived(checkCategoryBudgetTotalWarning(appStore.budgets));

  const categoriesWithoutBudget = $derived.by(() => {
    const budgetedIds = new Set(progressList.map((p) => p.categoryId));
    return appStore.categories.filter((c) => !budgetedIds.has(c.id));
  });

  // Load accurate cycle spend (not limited by 50-row pagination)
  $effect(() => {
    if (appStore.isLoading) return;
    appStore.transactions;
    appStore.budgets;
    appStore.paydayDate;
    appStore.user;

    const now = new Date();
    const todayStr = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
    const { start, end } = getCycleBounds(now, appStore.paydayDate);

    if (appStore.user) {
      loadingSpend = true;
      fetch(`/api/transactions/summary?start_date=${start}&end_date=${end}&today=${todayStr}`)
        .then((r) => r.json())
        .then((data) => {
          categorySpend = data.categorySpend ?? {};
          appStore.cycleCategorySpend = categorySpend;
        })
        .catch(console.error)
        .finally(() => {
          loadingSpend = false;
        });
    } else {
      db.transactions
        .toArray()
        .then((all) => {
          const cycleTxs = all.filter((t) => {
            const d = t.date ? t.date.slice(0, 10) : '';
            return d >= start && d <= end;
          });
          categorySpend = computeCategorySpendMap(cycleTxs);
          appStore.cycleCategorySpend = categorySpend;
          loadingSpend = false;
        })
        .catch(console.error);
    }
  });

  function openTotalBudgetModal() {
    editingTarget = 'GLOBAL';
    amountInput = totalBudgetObj ? String(Number(totalBudgetObj.limit_amount)) : '';
    isModalOpen = true;
  }

  function openCategoryBudgetModal(categoryId: string, currentLimit?: number) {
    editingTarget = categoryId;
    amountInput = currentLimit ? String(Number(currentLimit)) : '';
    isModalOpen = true;
  }

  function handleAmountInput(e: Event) {
    const target = e.target as HTMLInputElement;
    amountInput = target.value.replace(/\D/g, '');
  }

  async function handleSave(e: SubmitEvent) {
    e.preventDefault();
    const val = Number(amountInput);
    if (!val || val <= 0) {
      toast.error('Masukkan nominal budget yang valid');
      return;
    }

    isSaving = true;
    try {
      const catId = editingTarget === 'GLOBAL' ? null : editingTarget;
      await appStore.setBudget(val, 'monthly', catId);
      toast.success(catId ? 'Budget kategori berhasil disimpan' : 'Budget total bulanan disimpan');
      isModalOpen = false;
    } catch {
      toast.error('Gagal menyimpan budget');
    } finally {
      isSaving = false;
    }
  }

  async function confirmDelete() {
    if (!deleteTarget) return;
    try {
      await appStore.deleteBudget(deleteTarget.id);
      toast.success('Budget dihapus');
    } catch {
      toast.error('Gagal menghapus budget');
    } finally {
      deleteTarget = null;
    }
  }

  function barClass(status: BudgetStatus): string {
    if (status === 'exceeded') return 'bg-error';
    if (status === 'warning') return 'bg-amber-500';
    return 'bg-primary';
  }

  function badgeClass(status: BudgetStatus): string {
    if (status === 'exceeded') return 'bg-error/10 text-error';
    if (status === 'warning') return 'bg-amber-500/15 text-amber-600 dark:text-amber-400';
    return 'bg-primary/10 text-primary';
  }

  function modalTitle(): string {
    if (editingTarget === 'GLOBAL') return 'Budget Total Bulanan';
    const cat = appStore.categoryMap.get(editingTarget);
    return cat ? `Budget: ${cat.name}` : 'Budget Kategori';
  }
</script>

<TopAppBar />

<main class="max-w-2xl mx-auto px-6 pt-8 pb-32 space-y-8">
  <header>
    <h2 class="font-headline text-2xl font-bold text-on-surface">Budget & Pos Kategori</h2>
    <p class="text-on-surface-variant text-sm mt-0.5">
      Mengikuti siklus gajian: <span class="font-semibold text-on-surface">{cycle.label}</span>
    </p>
  </header>

  <!-- Total Monthly Budget Card -->
  <section class="p-5 rounded-3xl bg-surface-container-low border border-primary/15 flex items-center justify-between gap-4">
    <div>
      <p class="text-[10px] font-bold uppercase tracking-widest text-on-surface-variant/70">
        Budget Total Bulanan
      </p>
      {#if totalBudgetObj}
        <p class="font-headline text-2xl font-extrabold text-on-surface mt-1 amount-badge">
          Rp {formatNumber(totalBudgetObj.limit_amount)}
        </p>
      {:else}
        <p class="text-sm text-on-surface-variant mt-1">Belum diatur (opsional)</p>
      {/if}
    </div>
    <div class="flex items-center gap-2">
      {#if totalBudgetObj}
        <button
          type="button"
          onclick={() => (deleteTarget = { id: totalBudgetObj.id, label: 'Budget Total Bulanan' })}
          class="w-10 h-10 rounded-full hover:bg-error/10 text-error flex items-center justify-center cursor-pointer"
          title="Hapus budget total"
        >
          <span class="material-symbols-outlined text-[19px]">delete</span>
        </button>
      {/if}
      <button
        type="button"
        onclick={openTotalBudgetModal}
        class="px-4 py-2.5 rounded-full bg-primary text-on-primary text-xs font-bold shadow-sm active:scale-95 transition-transform cursor-pointer"
      >
        {totalBudgetObj ? 'Ubah' : 'Atur'}
      </button>
    </div>
  </section>

  <!-- Warning if Sum(Category Budgets) > Total Budget -->
  {#if warningInfo.exceedsTotal}
    <div class="p-4 rounded-2xl bg-amber-500/12 border border-amber-500/30 flex items-start gap-3">
      <span class="material-symbols-outlined text-amber-600 dark:text-amber-400 text-xl flex-shrink-0">
        warning
      </span>
      <div class="text-xs leading-relaxed">
        <p class="font-bold text-amber-800 dark:text-amber-300">
          Jumlah budget kategori melebihi budget total
        </p>
        <p class="text-on-surface-variant mt-0.5">
          Total seluruh pos kategori (<strong>Rp {formatNumber(warningInfo.sumCategoryBudgets)}</strong>)
          lebih besar dari budget bulanan total (<strong>Rp {formatNumber(warningInfo.totalBudget)}</strong>).
        </p>
      </div>
    </div>
  {/if}

  <!-- Active Category Budgets -->
  <section class="space-y-3">
    <div class="flex items-center justify-between">
      <h3 class="font-label text-xs uppercase tracking-widest text-on-surface-variant/70 ml-1">
        Pos Kategori Aktif ({progressList.length})
      </h3>
      {#if progressList.length > 0}
        <span class="text-xs font-semibold text-on-surface-variant">
          Total pos: Rp {formatNumber(warningInfo.sumCategoryBudgets)}
        </span>
      {/if}
    </div>

    {#if progressList.length === 0}
      <div class="p-6 rounded-3xl bg-surface-container-low border border-outline-variant/10 text-center">
        <p class="text-sm font-semibold text-on-surface">Belum ada budget per kategori</p>
        <p class="text-xs text-on-surface-variant mt-1">
          Pilih kategori di bawah untuk menetapkan batas pengeluaran siklus ini.
        </p>
      </div>
    {:else}
      <div class="space-y-3">
        {#each progressList as item (item.budgetId)}
          <div class="p-4 rounded-3xl bg-surface-container-low border border-outline-variant/10 space-y-3">
            <div class="flex items-center justify-between gap-3">
              <div class="flex items-center gap-3 min-w-0">
                <div
                  class="w-10 h-10 rounded-xl flex items-center justify-center flex-shrink-0"
                  style="background-color: {item.categoryColor}20; color: {item.categoryColor};"
                >
                  <span class="material-symbols-outlined">{item.categoryIcon}</span>
                </div>
                <div class="min-w-0">
                  <div class="flex items-center gap-2">
                    <h4 class="font-bold text-sm text-on-surface truncate">{item.categoryName}</h4>
                    <span class="text-[10px] font-bold px-2 py-0.5 rounded-full {badgeClass(item.status)}">
                      {item.status === 'exceeded'
                        ? `Lewat ${Math.round(item.percent)}%`
                        : item.status === 'warning'
                          ? `Peringatan ${Math.round(item.percent)}%`
                          : `${Math.round(item.percent)}%`}
                    </span>
                  </div>
                  <p class="text-xs text-on-surface-variant mt-0.5">
                    {#if loadingSpend}
                      Menghitung pemakaian...
                    {:else}
                      Terpakai <strong>Rp {formatNumber(item.spent)}</strong> dari Rp {formatNumber(item.limit)}
                    {/if}
                  </p>
                </div>
              </div>

              <div class="flex items-center gap-1 flex-shrink-0">
                <button
                  type="button"
                  onclick={() => openCategoryBudgetModal(item.categoryId, item.limit)}
                  class="w-9 h-9 rounded-full hover:bg-primary/10 text-primary flex items-center justify-center cursor-pointer"
                  title="Ubah batas"
                >
                  <span class="material-symbols-outlined text-[18px]">edit</span>
                </button>
                <button
                  type="button"
                  onclick={() => (deleteTarget = { id: item.budgetId, label: item.categoryName })}
                  class="w-9 h-9 rounded-full hover:bg-error/10 text-error flex items-center justify-center cursor-pointer"
                  title="Hapus batas"
                >
                  <span class="material-symbols-outlined text-[18px]">delete</span>
                </button>
              </div>
            </div>

            <div class="h-2.5 w-full rounded-full bg-surface-container-high overflow-hidden">
              <div
                class="h-full rounded-full transition-all duration-300 {barClass(item.status)}"
                style="width: {item.barPercent}%;"
              ></div>
            </div>

            <p class="text-[11px] {item.remaining < 0 ? 'text-error font-semibold' : 'text-on-surface-variant/70'}">
              {item.remaining < 0
                ? `Melebihi batas Rp ${formatNumber(Math.abs(item.remaining))}`
                : `Sisa Rp ${formatNumber(item.remaining)}`}
            </p>
          </div>
        {/each}
      </div>
    {/if}
  </section>

  <!-- Add Budget for Remaining Categories -->
  {#if categoriesWithoutBudget.length > 0}
    <section class="space-y-3">
      <h3 class="font-label text-xs uppercase tracking-widest text-on-surface-variant/70 ml-1">
        Tambah Batas untuk Kategori Lain
      </h3>
      <div class="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
        {#each categoriesWithoutBudget as cat (cat.id)}
          <button
            type="button"
            onclick={() => openCategoryBudgetModal(cat.id)}
            class="p-3.5 rounded-2xl bg-surface-container-low hover:bg-surface-container border border-outline-variant/10 flex items-center justify-between gap-3 transition-colors cursor-pointer text-left"
          >
            <div class="flex items-center gap-3 min-w-0">
              <div
                class="w-9 h-9 rounded-xl flex items-center justify-center flex-shrink-0"
                style="background-color: {cat.color}20; color: {cat.color};"
              >
                <span class="material-symbols-outlined text-[18px]">{cat.icon}</span>
              </div>
              <span class="font-semibold text-sm text-on-surface truncate">{cat.name}</span>
            </div>
            <span class="material-symbols-outlined text-primary text-lg flex-shrink-0">add_circle</span>
          </button>
        {/each}
      </div>
    </section>
  {/if}

  <!-- Modal -->
  {#if isModalOpen}
    <div
      class="fixed inset-0 z-[100] flex items-end sm:items-center justify-center p-0 sm:p-4 bg-black/60 backdrop-blur-sm animate-in fade-in duration-200"
      onclick={() => (isModalOpen = false)}
      role="button"
      tabindex="0"
      onkeydown={(e) => { if (e.key === 'Escape') isModalOpen = false; }}
    >
      <div
        class="w-full max-w-md bg-surface p-7 rounded-t-[36px] sm:rounded-[36px] shadow-2xl animate-in slide-in-from-bottom duration-300"
        onclick={(e) => e.stopPropagation()}
        role="presentation"
      >
        <div class="w-12 h-1.5 bg-outline-variant/30 rounded-full mx-auto mb-5 sm:hidden"></div>
        <h3 class="font-headline text-xl font-bold mb-1">{modalTitle()}</h3>
        <p class="text-xs text-on-surface-variant mb-6">
          Batas pengeluaran untuk siklus {cycle.label}.
        </p>

        <form onsubmit={handleSave} class="space-y-5">
          <div class="flex items-center gap-2 bg-surface-container-low border border-outline-variant/15 rounded-2xl px-4 py-3.5 focus-within:ring-2 focus-within:ring-primary/20">
            <span class="font-bold text-sm text-on-surface-variant">Rp</span>
            <input
              type="text"
              inputmode="numeric"
              value={amountInput ? Number(amountInput).toLocaleString('id-ID') : ''}
              oninput={handleAmountInput}
              placeholder="0"
              required
              class="w-full bg-transparent outline-none font-headline font-bold text-xl text-on-surface"
            />
          </div>

          <div class="flex gap-2 flex-wrap">
            {#each [250_000, 500_000, 1_000_000, 2_000_000, 3_000_000] as preset}
              <button
                type="button"
                onclick={() => (amountInput = String(preset))}
                class="px-3 py-1.5 rounded-full text-xs font-bold bg-surface-container text-on-surface-variant hover:bg-primary/10 hover:text-primary transition-colors cursor-pointer"
              >
                {preset >= 1_000_000 ? `${preset / 1_000_000}jt` : `${preset / 1_000}rb`}
              </button>
            {/each}
          </div>

          <div class="flex gap-3 pt-2">
            <button
              type="button"
              onclick={() => (isModalOpen = false)}
              class="px-5 py-3 rounded-full text-sm font-bold text-on-surface-variant hover:bg-surface-container cursor-pointer"
            >
              Batal
            </button>
            <button
              type="submit"
              disabled={isSaving}
              class="flex-1 py-3 rounded-full bg-primary text-on-primary font-bold text-sm shadow-md disabled:opacity-50 cursor-pointer"
            >
              {isSaving ? 'Menyimpan...' : 'Simpan Budget'}
            </button>
          </div>
        </form>
      </div>
    </div>
  {/if}
</main>

<BottomNavBar />

<ConfirmDialog
  open={deleteTarget !== null}
  onClose={() => (deleteTarget = null)}
  onConfirm={confirmDelete}
  variant="danger"
  icon="delete"
  title="Hapus Budget?"
  message="Batas anggaran untuk {deleteTarget?.label ?? 'pos ini'} akan dihapus."
  confirmLabel="Ya, Hapus"
  cancelLabel="Batal"
/>
