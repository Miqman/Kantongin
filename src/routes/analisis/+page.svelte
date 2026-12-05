<script lang="ts">
  import TopAppBar from '$lib/components/common/TopAppBar.svelte';
  import BottomNavBar from '$lib/components/common/BottomNavBar.svelte';
  import { appStore } from '$lib/stores/app.svelte';
  import { toast } from '$lib/stores/toast.svelte';
  import { formatNumber } from '$lib/utils';
  import { getLocalTodayISO } from '$lib/recurring';
  import {
    computeCycleAnalysis,
    getPaydayCycleByOffset,
    type AnalyticsTxLike,
    type CycleAnalysisResult,
  } from '$lib/analytics';
  import db from '$lib/db/dexie';

  let cycleOffset = $state(0);
  let loading = $state(true);
  let analysis = $state<CycleAnalysisResult | null>(null);
  let hoveredTrendIdx = $state<number | null>(null);

  const todayISO = getLocalTodayISO();
  const previewCycle = $derived(getPaydayCycleByOffset(todayISO, appStore.paydayDate, cycleOffset));

  let reqCounter = 0;

  async function loadAnalysis() {
    if (appStore.isLoading) return;
    const reqId = ++reqCounter;
    loading = true;
    hoveredTrendIdx = null;

    try {
      if (appStore.user) {
        const params = new URLSearchParams({
          payday: String(appStore.paydayDate),
          offset: String(cycleOffset),
          today: todayISO,
        });
        const res = await fetch(`/api/transactions/analytics?${params.toString()}`);
        if (!res.ok) throw new Error('Gagal memuat analisis');
        const json: CycleAnalysisResult = await res.json();
        if (reqId !== reqCounter) return;
        analysis = json;
      } else {
        const [localTxs, localCats] = await Promise.all([
          db.transactions.toArray(),
          db.categories.toArray(),
        ]);
        if (reqId !== reqCounter) return;

        analysis = computeCycleAnalysis(
          localTxs as unknown as AnalyticsTxLike[],
          localCats,
          todayISO,
          appStore.paydayDate,
          cycleOffset
        );
      }
    } catch (err) {
      if (reqId === reqCounter) {
        toast.error(err instanceof Error ? err.message : 'Gagal memuat data analisis');
      }
    } finally {
      if (reqId === reqCounter) {
        loading = false;
      }
    }
  }

  $effect(() => {
    cycleOffset;
    appStore.paydayDate;
    appStore.user;
    appStore.isLoading;
    appStore.transactions;

    loadAnalysis();
  });

  const maxTrendValue = $derived.by(() => {
    if (!analysis) return 1000;
    let max = 1000;
    for (const pt of analysis.trend6Cycles) {
      if (pt.income > max) max = pt.income;
      if (pt.expense > max) max = pt.expense;
    }
    return max * 1.15;
  });

  function formatCompact(num: number): string {
    return new Intl.NumberFormat('id-ID', { notation: 'compact', maximumFractionDigits: 1 }).format(
      num
    );
  }

  function formatShortDate(iso: string): string {
    const [y, m, d] = iso.slice(0, 10).split('-').map(Number);
    return new Date(y, m - 1, d).toLocaleDateString('id-ID', {
      day: '2-digit',
      month: 'short',
    });
  }

  const trendChartHeight = 120;
</script>

<TopAppBar />

<main class="px-5 pt-5 pb-28 max-w-2xl mx-auto space-y-7">
  <!-- Header & Cycle Picker -->
  <header class="space-y-4">
    <div class="flex items-center justify-between gap-2">
      <div>
        <h1 class="font-headline text-2xl font-bold tracking-tight text-on-surface">Analisis</h1>
        <p class="text-xs text-on-surface-variant/70 mt-0.5">
          Ringkasan per siklus gajian (transfer tidak dihitung)
        </p>
      </div>
      {#if cycleOffset > 0}
        <button
          type="button"
          onclick={() => (cycleOffset = 0)}
          class="px-3 py-1.5 rounded-full bg-primary/10 text-primary text-xs font-bold hover:bg-primary/20 transition-colors cursor-pointer"
        >
          Siklus ini
        </button>
      {/if}
    </div>

    <!-- Cycle Navigator -->
    <div class="flex items-center justify-between p-2 rounded-2xl bg-surface-container-low border border-outline-variant/10">
      <button
        type="button"
        onclick={() => (cycleOffset += 1)}
        class="w-10 h-10 rounded-xl hover:bg-surface-container flex items-center justify-center text-on-surface transition-colors cursor-pointer"
        aria-label="Siklus sebelumnya"
      >
        <span class="material-symbols-outlined">chevron_left</span>
      </button>

      <div class="text-center">
        <p class="font-headline font-bold text-sm text-on-surface">
          {analysis?.cycle.label ?? previewCycle.label}
        </p>
        <p class="text-[10px] text-on-surface-variant/60 font-medium">
          {analysis?.cycle.start ?? previewCycle.start} s/d {analysis?.cycle.end ?? previewCycle.end}
        </p>
      </div>

      <button
        type="button"
        disabled={cycleOffset === 0}
        onclick={() => (cycleOffset = Math.max(0, cycleOffset - 1))}
        class="w-10 h-10 rounded-xl hover:bg-surface-container flex items-center justify-center text-on-surface transition-colors cursor-pointer disabled:opacity-30 disabled:cursor-not-allowed"
        aria-label="Siklus berikutnya"
      >
        <span class="material-symbols-outlined">chevron_right</span>
      </button>
    </div>
  </header>

  {#if loading}
    <div class="space-y-4">
      <div class="grid grid-cols-3 gap-3">
        <div class="h-24 rounded-2xl skeleton-wave"></div>
        <div class="h-24 rounded-2xl skeleton-wave"></div>
        <div class="h-24 rounded-2xl skeleton-wave"></div>
      </div>
      <div class="h-44 rounded-2xl skeleton-wave"></div>
      <div class="h-52 rounded-2xl skeleton-wave"></div>
    </div>
  {:else if analysis}
    <!-- 1. Total Pemasukan, Pengeluaran & Selisih -->
    <section class="grid grid-cols-1 sm:grid-cols-3 gap-3">
      <div class="p-4 rounded-2xl bg-surface-container-low border border-outline-variant/10 space-y-1">
        <p class="font-label text-[10px] font-bold uppercase tracking-wider text-on-surface-variant/60">
          Pemasukan
        </p>
        <p class="font-headline text-lg font-extrabold text-secondary amount-badge">
          + Rp {formatNumber(analysis.totals.income)}
        </p>
      </div>

      <div class="p-4 rounded-2xl bg-surface-container-low border border-outline-variant/10 space-y-1">
        <p class="font-label text-[10px] font-bold uppercase tracking-wider text-on-surface-variant/60">
          Pengeluaran
        </p>
        <p class="font-headline text-lg font-extrabold text-error amount-badge">
          - Rp {formatNumber(analysis.totals.expense)}
        </p>
      </div>

      <div class="p-4 rounded-2xl bg-surface-container-high border border-outline-variant/10 space-y-1">
        <p class="font-label text-[10px] font-bold uppercase tracking-wider text-on-surface-variant/60">
          Selisih Bersih
        </p>
        <p
          class="font-headline text-lg font-extrabold amount-badge {analysis.totals.net >= 0
            ? 'text-secondary'
            : 'text-error'}"
        >
          {analysis.totals.net >= 0 ? '+' : '-'} Rp {formatNumber(Math.abs(analysis.totals.net))}
        </p>
      </div>
    </section>

    {#if analysis.isEmpty}
      <!-- Empty Cycle State -->
      <section class="p-10 rounded-3xl bg-surface-container-low border border-outline-variant/10 text-center space-y-2">
        <div class="w-12 h-12 rounded-2xl bg-surface-container-high flex items-center justify-center mx-auto">
          <span class="material-symbols-outlined text-on-surface-variant/50 text-2xl">query_stats</span>
        </div>
        <h2 class="font-headline font-bold text-base text-on-surface">Belum ada transaksi di siklus ini</h2>
        <p class="text-xs text-on-surface-variant/70">
          Coba geser ke siklus sebelumnya atau catat transaksi baru untuk melihat porsi & perbandingan kategori.
        </p>
      </section>
    {:else}
      <!-- 2. Porsi Pengeluaran per Kategori -->
      <section class="space-y-3">
        <div class="flex items-center justify-between">
          <h2 class="font-headline text-base font-bold text-on-surface">Porsi Pengeluaran per Kategori</h2>
          <span class="text-xs text-on-surface-variant/70 font-medium">
            {analysis.categoryShares.length} kategori
          </span>
        </div>

        {#if analysis.categoryShares.length === 0}
          <p class="text-xs text-on-surface-variant/70 p-4 rounded-2xl bg-surface-container-low">
            Tidak ada pengeluaran pada siklus ini.
          </p>
        {:else}
          <div class="p-4 rounded-2xl bg-surface-container-low border border-outline-variant/10 space-y-4">
            <!-- Stacked share bar -->
            <div class="h-3 w-full rounded-full overflow-hidden flex bg-surface-container-high">
              {#each analysis.categoryShares as item (item.categoryId)}
                <div
                  style="width: {item.sharePercent}%; background-color: {item.color};"
                  title="{item.name}: {item.sharePercent.toFixed(1)}%"
                ></div>
              {/each}
            </div>

            <!-- Category breakdown list -->
            <div class="space-y-3">
              {#each analysis.categoryShares as item (item.categoryId)}
                <div class="space-y-1.5">
                  <div class="flex items-center justify-between gap-2">
                    <div class="flex items-center gap-2.5 min-w-0">
                      <div
                        class="w-8 h-8 rounded-xl flex items-center justify-center flex-shrink-0"
                        style="background-color: {item.color}20; color: {item.color};"
                      >
                        <span class="material-symbols-outlined text-[17px]">{item.icon}</span>
                      </div>
                      <div class="min-w-0">
                        <p class="text-sm font-bold text-on-surface truncate">{item.name}</p>
                        <p class="text-[10px] text-on-surface-variant/60">{item.txCount} transaksi</p>
                      </div>
                    </div>

                    <div class="text-right flex-shrink-0">
                      <p class="text-sm font-extrabold text-on-surface amount-badge">
                        Rp {formatNumber(item.amount)}
                      </p>
                      <p class="text-[10px] font-bold text-on-surface-variant/70">
                        {item.sharePercent.toFixed(1)}%
                      </p>
                    </div>
                  </div>
                  <div class="h-1.5 w-full rounded-full bg-surface-container-high overflow-hidden">
                    <div
                      class="h-full rounded-full"
                      style="width: {Math.min(100, item.sharePercent)}%; background-color: {item.color};"
                    ></div>
                  </div>
                </div>
              {/each}
            </div>
          </div>
        {/if}
      </section>

      <!-- 3. Perbandingan dengan Siklus Sebelumnya (per Kategori) -->
      <section class="space-y-3">
        <div>
          <h2 class="font-headline text-base font-bold text-on-surface">
            Perbandingan vs Siklus Sebelumnya
          </h2>
          <p class="text-[11px] text-on-surface-variant/60">
            Dibandingkan dengan {analysis.previousCycle.label}
          </p>
        </div>

        {#if analysis.categoryComparisons.length === 0}
          <p class="text-xs text-on-surface-variant/70 p-4 rounded-2xl bg-surface-container-low">
            Belum ada data pembanding dari siklus sebelumnya.
          </p>
        {:else}
          <div class="space-y-2">
            {#each analysis.categoryComparisons as cmp (cmp.categoryId)}
              {@const isUp = cmp.deltaAmount > 0}
              {@const isDown = cmp.deltaAmount < 0}
              <div class="p-3.5 rounded-2xl bg-surface-container-low border border-outline-variant/10 flex items-center justify-between gap-3">
                <div class="flex items-center gap-2.5 min-w-0">
                  <div
                    class="w-9 h-9 rounded-xl flex items-center justify-center flex-shrink-0"
                    style="background-color: {cmp.color}20; color: {cmp.color};"
                  >
                    <span class="material-symbols-outlined text-[18px]">{cmp.icon}</span>
                  </div>
                  <div class="min-w-0">
                    <p class="text-sm font-bold text-on-surface truncate">{cmp.name}</p>
                    <p class="text-[11px] text-on-surface-variant/70">
                      Rp {formatNumber(cmp.previousAmount)} → <strong class="text-on-surface">Rp {formatNumber(cmp.currentAmount)}</strong>
                    </p>
                  </div>
                </div>

                <div class="text-right flex-shrink-0">
                  <span
                    class="inline-flex items-center gap-0.5 px-2 py-0.5 rounded-full text-[10px] font-bold {isUp
                      ? 'bg-error/10 text-error'
                      : isDown
                        ? 'bg-secondary/10 text-secondary'
                        : 'bg-surface-container-high text-on-surface-variant'}"
                  >
                    {#if cmp.deltaPercent === null}
                      Baru
                    {:else}
                      {cmp.deltaPercent > 0 ? '+' : ''}{cmp.deltaPercent.toFixed(0)}%
                    {/if}
                  </span>
                  <p class="text-[10px] font-semibold mt-0.5 {isUp ? 'text-error' : isDown ? 'text-secondary' : 'text-on-surface-variant/60'}">
                    {cmp.deltaAmount > 0 ? '+' : cmp.deltaAmount < 0 ? '-' : ''}Rp {formatCompact(Math.abs(cmp.deltaAmount))}
                  </p>
                </div>
              </div>
            {/each}
          </div>
        {/if}
      </section>

      <!-- 5. Lima Pengeluaran Terbesar -->
      <section class="space-y-3">
        <h2 class="font-headline text-base font-bold text-on-surface">Lima Pengeluaran Terbesar</h2>
        {#if analysis.topExpenses.length === 0}
          <p class="text-xs text-on-surface-variant/70 p-4 rounded-2xl bg-surface-container-low">
            Tidak ada pengeluaran pada siklus ini.
          </p>
        {:else}
          <div class="space-y-2">
            {#each analysis.topExpenses as tx, idx (tx.id)}
              {@const walletName = tx.walletId ? appStore.walletMap.get(tx.walletId)?.name : undefined}
              <div class="p-3.5 rounded-2xl bg-surface-container-low border border-outline-variant/10 flex items-center justify-between gap-3">
                <div class="flex items-center gap-3 min-w-0">
                  <span class="w-6 text-center font-headline font-extrabold text-xs text-on-surface-variant/60">
                    #{idx + 1}
                  </span>
                  <div
                    class="w-9 h-9 rounded-xl flex items-center justify-center flex-shrink-0"
                    style="background-color: {tx.categoryColor}20; color: {tx.categoryColor};"
                  >
                    <span class="material-symbols-outlined text-[18px]">{tx.categoryIcon}</span>
                  </div>
                  <div class="min-w-0">
                    <p class="text-sm font-bold text-on-surface truncate">{tx.note}</p>
                    <p class="text-[11px] text-on-surface-variant/65 truncate">
                      {tx.categoryName} · {formatShortDate(tx.date)}{#if walletName} · {walletName}{/if}
                    </p>
                  </div>
                </div>
                <p class="font-headline font-extrabold text-sm text-error flex-shrink-0 amount-badge">
                  - Rp {formatNumber(tx.amount)}
                </p>
              </div>
            {/each}
          </div>
        {/if}
      </section>
    {/if}

    <!-- 4. Tren 6 Siklus Terakhir (tetap tampil meski siklus terpilih kosong) -->
    <section class="space-y-3">
      <div class="flex justify-between items-center">
        <h2 class="font-headline text-base font-bold text-on-surface">Tren 6 Siklus Terakhir</h2>
        <div class="flex items-center gap-3">
          <div class="flex items-center gap-1.5">
            <span class="w-2 h-2 rounded-full bg-secondary/80"></span>
            <span class="text-[9px] font-semibold text-on-surface-variant/60 uppercase tracking-wider">Masuk</span>
          </div>
          <div class="flex items-center gap-1.5">
            <span class="w-2 h-2 rounded-full bg-error/80"></span>
            <span class="text-[9px] font-semibold text-on-surface-variant/60 uppercase tracking-wider">Keluar</span>
          </div>
        </div>
      </div>

      <div class="bg-surface-container-low px-4 pt-5 pb-4 rounded-2xl border border-outline-variant/10">
        <div class="relative w-full h-[190px] flex flex-col justify-end select-none">
          {#if hoveredTrendIdx !== null && analysis.trend6Cycles[hoveredTrendIdx]}
            {@const pt = analysis.trend6Cycles[hoveredTrendIdx]}
            <div
              class="absolute top-0 left-1/2 -translate-x-1/2 z-20 bg-surface-container-highest px-3 py-2 rounded-xl shadow-xl border border-outline-variant/15 text-[11px] flex flex-wrap items-center justify-center gap-2 whitespace-nowrap pointer-events-none"
            >
              <span class="font-bold text-on-surface">{pt.label}</span>
              <span class="text-secondary font-bold">+Rp {formatCompact(pt.income)}</span>
              <span class="text-error font-bold">-Rp {formatCompact(pt.expense)}</span>
            </div>
          {/if}

          <div class="flex items-end justify-between w-full h-[145px] px-1 pt-8">
            {#each analysis.trend6Cycles as pt, idx (pt.start)}
              {@const incH = pt.income > 0 ? Math.max(6, Math.round((pt.income / maxTrendValue) * trendChartHeight)) : 4}
              {@const expH = pt.expense > 0 ? Math.max(6, Math.round((pt.expense / maxTrendValue) * trendChartHeight)) : 4}
              {@const isActive = idx === 5}
              {@const isHovered = hoveredTrendIdx === idx}

              <div
                role="button"
                tabindex="0"
                class="flex flex-col items-center gap-1.5 flex-1 cursor-pointer group"
                onmouseenter={() => (hoveredTrendIdx = idx)}
                onmouseleave={() => (hoveredTrendIdx = null)}
                onclick={() => (hoveredTrendIdx = hoveredTrendIdx === idx ? null : idx)}
                onkeydown={(e) => { if (e.key === 'Enter') hoveredTrendIdx = hoveredTrendIdx === idx ? null : idx; }}
              >
                <div
                  class="flex items-end gap-1 px-1.5 py-1 rounded-lg transition-colors {isHovered || isActive ? 'bg-surface-container/70' : ''}"
                >
                  <div
                    style="height: {incH}px;"
                    class="w-2.5 sm:w-3 rounded-t-sm transition-all duration-300 {pt.income > 0 ? 'bg-secondary/80 group-hover:bg-secondary' : 'bg-outline-variant/20'}"
                  ></div>
                  <div
                    style="height: {expH}px;"
                    class="w-2.5 sm:w-3 rounded-t-sm transition-all duration-300 {pt.expense > 0 ? 'bg-error/80 group-hover:bg-error' : 'bg-outline-variant/20'}"
                  ></div>
                </div>
                <span
                  class="text-[9px] font-semibold uppercase tracking-wide text-center leading-tight {isActive ? 'text-primary font-bold' : 'text-on-surface-variant/60'}"
                >
                  {pt.shortLabel}
                </span>
              </div>
            {/each}
          </div>
        </div>
      </div>
    </section>
  {/if}
</main>

<BottomNavBar />
