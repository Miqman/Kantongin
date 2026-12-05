<script lang="ts">
  import { appStore } from '$lib/stores/app.svelte';
  import { getCycleBounds } from '$lib/cycle';
  import { formatNumber } from '$lib/utils';
  import {
    computeCategoryBudgetProgress,
    getTopCategoryBudgets,
    type BudgetStatus,
  } from '$lib/budget-helpers';

  const cycle = $derived(getCycleBounds(new Date(), appStore.paydayDate));

  const topThree = $derived.by(() => {
    const all = computeCategoryBudgetProgress(
      appStore.budgets,
      appStore.cycleCategorySpend,
      appStore.categories
    );
    return getTopCategoryBudgets(all, 3);
  });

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

  function statusLabel(status: BudgetStatus, percent: number): string {
    const pct = `${Math.round(percent)}%`;
    if (status === 'exceeded') return `Lewat (${pct})`;
    if (status === 'warning') return `Hampir habis (${pct})`;
    return pct;
  }
</script>

{#if topThree.length > 0}
  <section class="space-y-3">
    <div class="flex justify-between items-center">
      <div>
        <h2 class="font-headline text-base font-bold tracking-tight text-on-surface">
          Budget kategori
        </h2>
        <p class="text-[10px] text-on-surface-variant/60 font-medium">
          Siklus {cycle.label} · 3 pos paling mendekati batas
        </p>
      </div>
      <a
        href="/profil/budgets"
        class="text-[10px] font-semibold text-primary/80 hover:text-primary uppercase tracking-[0.1em] flex items-center gap-0.5"
      >
        Atur
        <span class="material-symbols-outlined text-[12px]">chevron_right</span>
      </a>
    </div>

    <div class="space-y-2.5">
      {#each topThree as item (item.budgetId)}
        <div
          class="p-4 rounded-2xl bg-surface-container-low border transition-colors {item.status === 'exceeded'
            ? 'border-error/25'
            : item.status === 'warning'
              ? 'border-amber-500/25'
              : 'border-outline-variant/10'} space-y-2.5"
        >
          <div class="flex items-center justify-between gap-2">
            <div class="flex items-center gap-2.5 min-w-0">
              <div
                class="w-8 h-8 rounded-xl flex items-center justify-center flex-shrink-0"
                style="background-color: {item.categoryColor}20; color: {item.categoryColor};"
              >
                <span class="material-symbols-outlined text-[18px]">{item.categoryIcon}</span>
              </div>
              <div class="min-w-0">
                <p class="font-bold text-sm text-on-surface truncate">{item.categoryName}</p>
                <p class="text-[11px] text-on-surface-variant">
                  Rp {formatNumber(item.spent)} / Rp {formatNumber(item.limit)}
                </p>
              </div>
            </div>

            <span class="text-[10px] font-bold px-2.5 py-1 rounded-full flex-shrink-0 {badgeClass(item.status)}">
              {statusLabel(item.status, item.percent)}
            </span>
          </div>

          <!-- Progress bar -->
          <div class="h-2 w-full rounded-full bg-surface-container-high overflow-hidden">
            <div
              class="h-full rounded-full transition-all duration-300 {barClass(item.status)}"
              style="width: {item.barPercent}%;"
            ></div>
          </div>
        </div>
      {/each}
    </div>
  </section>
{/if}
