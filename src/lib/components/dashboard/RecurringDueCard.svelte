<script lang="ts">
  import { appStore } from '$lib/stores/app.svelte';
  import { toast } from '$lib/stores/toast.svelte';
  import { formatNumber } from '$lib/utils';
  import type { RecurringRule } from '$lib/types';

  let busyIds = $state<Record<string, boolean>>({});

  function formatPeriodDate(iso: string): string {
    const [y, m, d] = iso.slice(0, 10).split('-').map(Number);
    return new Date(y, m - 1, d).toLocaleDateString('id-ID', {
      day: 'numeric',
      month: 'short',
      year: 'numeric',
    });
  }

  async function handleConfirm(rule: RecurringRule) {
    if (busyIds[rule.id]) return;
    busyIds = { ...busyIds, [rule.id]: true };
    try {
      const ok = await appStore.confirmRecurringRule(rule);
      if (ok) toast.success('Transaksi berulang dicatat');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Gagal mencatat transaksi berulang');
    } finally {
      const next = { ...busyIds };
      delete next[rule.id];
      busyIds = next;
    }
  }

  async function handleSkip(rule: RecurringRule) {
    if (busyIds[rule.id]) return;
    busyIds = { ...busyIds, [rule.id]: true };
    try {
      const ok = await appStore.skipRecurringRule(rule);
      if (ok) toast.info('Jadwal periode ini dilewati');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Gagal melewati jadwal');
    } finally {
      const next = { ...busyIds };
      delete next[rule.id];
      busyIds = next;
    }
  }
</script>

{#if appStore.dueRecurringRules.length > 0}
  <section class="space-y-3">
    <div class="flex items-center justify-between">
      <div class="flex items-center gap-2">
        <span class="material-symbols-outlined text-primary text-[18px]">event_upcoming</span>
        <h2 class="font-headline text-base font-bold tracking-tight text-on-surface">
          Jadwal jatuh tempo ({appStore.dueRecurringRules.length})
        </h2>
      </div>
      <a
        href="/profil/recurring"
        class="text-[10px] font-semibold text-primary/80 hover:text-primary uppercase tracking-[0.1em] flex items-center gap-0.5"
      >
        Kelola
        <span class="material-symbols-outlined text-[12px]">chevron_right</span>
      </a>
    </div>

    <div class="space-y-2.5">
      {#each appStore.dueRecurringRules as rule (rule.id + rule.next_date)}
        {@const cat = rule.category ?? appStore.categoryMap.get(rule.category_id)}
        {@const wallet = appStore.walletMap.get(rule.wallet_id)}
        {@const isBusy = Boolean(busyIds[rule.id])}
        {@const isIncome = rule.type === 'income'}
        <div
          class="p-4 rounded-2xl bg-surface-container-low border border-primary/15 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
        >
          <div class="flex items-center gap-3 min-w-0">
            <div
              class="w-10 h-10 rounded-xl flex items-center justify-center flex-shrink-0 {isIncome
                ? 'bg-secondary/10 text-secondary'
                : 'bg-primary/10 text-primary'}"
            >
              <span class="material-symbols-outlined text-[20px]">{cat?.icon || 'repeat'}</span>
            </div>
            <div class="min-w-0">
              <div class="flex items-center gap-2">
                <p class="font-bold text-sm text-on-surface truncate">
                  {rule.note || cat?.name || 'Transaksi Berulang'}
                </p>
                <span class="text-[10px] font-bold px-2 py-0.5 rounded-full bg-surface-container-high text-on-surface-variant flex-shrink-0">
                  {formatPeriodDate(rule.next_date)}
                </span>
              </div>
              <p class="text-xs text-on-surface-variant mt-0.5 truncate">
                <span class="font-bold {isIncome ? 'text-secondary' : 'text-on-surface'}">
                  {isIncome ? '+' : '-'} Rp {formatNumber(rule.amount)}
                </span>
                {#if cat?.name}
                  · {cat.name}
                {/if}
                {#if wallet?.name}
                  · {wallet.name}
                {/if}
              </p>
            </div>
          </div>

          <div class="flex items-center gap-2 flex-shrink-0">
            <button
              type="button"
              disabled={isBusy}
              onclick={() => handleSkip(rule)}
              class="px-3.5 py-2 rounded-full text-xs font-bold bg-surface-container hover:bg-surface-container-high text-on-surface-variant transition-colors disabled:opacity-50 cursor-pointer"
            >
              Lewati
            </button>
            <button
              type="button"
              disabled={isBusy}
              onclick={() => handleConfirm(rule)}
              class="px-4 py-2 rounded-full text-xs font-bold bg-primary text-on-primary hover:opacity-90 active:scale-95 transition-all disabled:opacity-50 cursor-pointer shadow-sm"
            >
              {isBusy ? 'Memproses...' : 'Catat'}
            </button>
          </div>
        </div>
      {/each}
    </div>
  </section>
{/if}
