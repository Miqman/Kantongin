<script lang="ts">
  import { goto } from '$app/navigation';
  import TopAppBar from '$lib/components/common/TopAppBar.svelte';
  import BottomNavBar from '$lib/components/common/BottomNavBar.svelte';
  import TransactionItem from '$lib/components/transactions/TransactionItem.svelte';
  import DateFilterPicker from '$lib/components/transactions/DateFilterPicker.svelte';
  import CategoryFilterPicker from '$lib/components/transactions/CategoryFilterPicker.svelte';
  import { historyFilters, dateFilterToRange } from '$lib/stores/filters.svelte';
  import { appStore } from '$lib/stores/app.svelte';
  import { toast } from '$lib/stores/toast.svelte';
  import { resolveTxType, txAbsAmount } from '$lib/wallet-helpers';
  import db from '$lib/db/dexie';
  import type { Transaction } from '$lib/types';

  let transactions = $state<Transaction[]>([]);
  let isLoading = $state(true);
  let isLoadingMore = $state(false);
  let hasMore = $state(false);
  let nextCursor = $state<string | null>(null);

  let debouncedSearch = $state(historyFilters.searchQuery);

  $effect(() => {
    const q = historyFilters.searchQuery;
    if (q === '') {
      debouncedSearch = '';
      return;
    }
    const timer = setTimeout(() => {
      debouncedSearch = q;
    }, 300);
    return () => clearTimeout(timer);
  });

  function buildApiUrl(cursor?: string): string {
    const p = new URLSearchParams();
    const range = dateFilterToRange(historyFilters.dateFilter);
    if (range.start) p.set('start_date', range.start);
    if (range.end) p.set('end_date', range.end);
    if (historyFilters.type !== 'ALL') p.set('type', historyFilters.type);
    if (historyFilters.categoryId !== 'ALL') p.set('category_id', historyFilters.categoryId);
    if (historyFilters.walletId !== 'ALL') p.set('wallet_id', historyFilters.walletId);
    if (debouncedSearch.trim()) p.set('search', debouncedSearch.trim());
    if (cursor) p.set('cursor', cursor);
    return `/api/transactions?${p.toString()}`;
  }

  let fetchRequestId = 0;
  async function loadTransactions() {
    if (appStore.isLoading) return;

    const reqId = ++fetchRequestId;
    isLoading = true;
    nextCursor = null;

    try {
      if (appStore.user) {
        const res = await fetch(buildApiUrl());
        if (!res.ok) throw new Error('Gagal memuat transaksi');
        const json = await res.json();
        if (reqId !== fetchRequestId) return;

        transactions = (json.data ?? []).map((tx: Transaction) => ({
          ...tx,
          type: resolveTxType(tx),
          amount: txAbsAmount(tx),
        }));
        nextCursor = json.nextCursor ?? null;
        hasMore = json.hasMore ?? false;
      } else {
        const all = await db.transactions.orderBy('date').reverse().toArray();
        if (reqId !== fetchRequestId) return;

        const catMap = appStore.categoryMap;
        let list: Transaction[] = all.map((tx) => ({
          ...tx,
          type: resolveTxType(tx),
          amount: txAbsAmount(tx),
          wallet_id: tx.wallet_id || appStore.primaryWalletId,
          to_wallet_id: tx.to_wallet_id ?? null,
          category: tx.category_id ? (catMap.get(tx.category_id) ?? null) : null,
        }));

        if (historyFilters.type !== 'ALL') {
          list = list.filter((t) => resolveTxType(t) === historyFilters.type);
        }

        if (historyFilters.categoryId !== 'ALL') {
          list = list.filter((t) => t.category_id === historyFilters.categoryId);
        }

        if (historyFilters.walletId !== 'ALL') {
          list = list.filter(
            (t) =>
              t.wallet_id === historyFilters.walletId ||
              t.to_wallet_id === historyFilters.walletId
          );
        }

        const range = dateFilterToRange(historyFilters.dateFilter);
        if (range.start) list = list.filter((t) => t.date.slice(0, 10) >= range.start!);
        if (range.end) list = list.filter((t) => t.date.slice(0, 10) <= range.end!);

        if (debouncedSearch.trim()) {
          const q = debouncedSearch.trim().toLowerCase();
          list = list.filter(
            (t) =>
              (t.note && t.note.toLowerCase().includes(q)) ||
              (t.category?.name?.toLowerCase().includes(q)) ||
              (t.category_id && catMap.get(t.category_id)?.name?.toLowerCase().includes(q))
          );
        }

        transactions = list;
        hasMore = false;
        nextCursor = null;
      }
    } catch {
      toast.error('Gagal memuat riwayat transaksi');
    } finally {
      if (reqId === fetchRequestId) {
        isLoading = false;
      }
    }
  }

  async function loadMore() {
    if (!appStore.user || isLoadingMore || !hasMore || !nextCursor) return;
    isLoadingMore = true;
    try {
      const res = await fetch(buildApiUrl(nextCursor));
      if (!res.ok) throw new Error('Gagal memuat lebih banyak');
      const json = await res.json();
      const newItems: Transaction[] = (json.data ?? []).map((tx: Transaction) => ({
        ...tx,
        type: resolveTxType(tx),
        amount: txAbsAmount(tx),
      }));

      const existingIds = new Set(transactions.map((t) => t.id));
      const deduped = newItems.filter((t) => !existingIds.has(t.id));

      transactions = [...transactions, ...deduped];
      nextCursor = json.nextCursor ?? null;
      hasMore = json.hasMore ?? false;
    } catch {
      toast.error('Gagal memuat lebih banyak transaksi');
    } finally {
      isLoadingMore = false;
    }
  }

  $effect(() => {
    debouncedSearch;
    historyFilters.categoryId;
    historyFilters.walletId;
    historyFilters.dateFilter;
    historyFilters.type;
    appStore.user;
    appStore.isLoading;

    loadTransactions();
  });

  let groupedTransactions = $derived.by(() => {
    const groups: { date: string; displayDate: string; totalExpense: number; items: Transaction[] }[] = [];
    const map = new Map<string, Transaction[]>();

    transactions.forEach((t) => {
      const dateKey = t.date.slice(0, 10);
      const arr = map.get(dateKey) || [];
      arr.push(t);
      map.set(dateKey, arr);
    });

    for (const [dateStr, items] of map.entries()) {
      // Hanya jumlahkan pengeluaran (transfer tidak dihitung sebagai pengeluaran harian)
      const totalExpense = items
        .filter((t) => resolveTxType(t) === 'expense')
        .reduce((sum, t) => sum + txAbsAmount(t), 0);

      const d = new Date(dateStr);
      const displayDate = d.toLocaleDateString('id-ID', {
        weekday: 'long',
        day: 'numeric',
        month: 'long',
      });

      groups.push({
        date: dateStr,
        displayDate,
        totalExpense,
        items,
      });
    }

    return groups;
  });

  async function handleDelete(id: string) {
    try {
      await appStore.deleteTransaction(id);
      transactions = transactions.filter((t) => t.id !== id);
      toast.success('Transaksi berhasil dihapus');
    } catch {
      toast.error('Gagal menghapus transaksi');
    }
  }

  function handleEdit(id: string) {
    goto(`/tambah?edit=${id}`);
  }
</script>

<TopAppBar />

<main class="px-5 pt-4 pb-32 max-w-2xl mx-auto space-y-6">
  <!-- Title & Search Bar -->
  <div class="space-y-4">
    <div class="flex justify-between items-center">
      <h1 class="font-headline text-2xl font-bold tracking-tight text-on-surface">Riwayat Transaksi</h1>
      <span class="text-xs font-semibold text-on-surface-variant/70">
        {transactions.length} transaksi
      </span>
    </div>

    <!-- Search Input -->
    <div class="relative flex items-center bg-surface-container-low rounded-2xl px-4 py-3 border border-outline-variant/10 focus-within:ring-2 focus-within:ring-primary/20">
      <span class="material-symbols-outlined text-on-surface-variant/50 text-xl mr-2.5">search</span>
      <input
        type="text"
        bind:value={historyFilters.searchQuery}
        placeholder="Cari transaksi atau catatan..."
        class="w-full bg-transparent text-sm text-on-surface outline-none placeholder:text-on-surface-variant/40"
      />
      {#if historyFilters.searchQuery}
        <button
          type="button"
          onclick={() => (historyFilters.searchQuery = '')}
          class="text-on-surface-variant/50 hover:text-on-surface"
        >
          <span class="material-symbols-outlined text-base">close</span>
        </button>
      {/if}
    </div>

    <!-- Filter Buttons (Category, Wallet, Date, Type) -->
    <div class="flex flex-wrap items-center gap-2">
      <CategoryFilterPicker
        value={historyFilters.categoryId}
        categories={appStore.categories}
        onChange={(id) => (historyFilters.categoryId = id)}
      />

      {#if appStore.wallets.length > 1}
        <select
          aria-label="Filter dompet"
          bind:value={historyFilters.walletId}
          class="px-3 py-1.5 rounded-full bg-surface-container-low border border-outline-variant/15 text-xs font-semibold text-on-surface outline-none cursor-pointer"
        >
          <option value="ALL">Semua Dompet</option>
          {#each appStore.wallets as w (w.id)}
            <option value={w.id}>{w.name}</option>
          {/each}
        </select>
      {/if}

      <DateFilterPicker
        value={historyFilters.dateFilter}
        onChange={(v) => (historyFilters.dateFilter = v)}
      />

      <!-- Type Pills -->
      <div class="flex items-center gap-1 p-0.5 bg-surface-container-low rounded-full border border-outline-variant/10 ml-auto text-xs font-semibold">
        <button
          type="button"
          onclick={() => (historyFilters.type = 'ALL')}
          class="px-2.5 py-1 rounded-full transition-colors cursor-pointer {historyFilters.type === 'ALL' ? 'bg-surface shadow text-primary' : 'text-on-surface-variant/70'}"
        >
          Semua
        </button>
        <button
          type="button"
          onclick={() => (historyFilters.type = 'expense')}
          class="px-2.5 py-1 rounded-full transition-colors cursor-pointer {historyFilters.type === 'expense' ? 'bg-surface shadow text-error' : 'text-on-surface-variant/70'}"
        >
          Keluar
        </button>
        <button
          type="button"
          onclick={() => (historyFilters.type = 'income')}
          class="px-2.5 py-1 rounded-full transition-colors cursor-pointer {historyFilters.type === 'income' ? 'bg-surface shadow text-secondary' : 'text-on-surface-variant/70'}"
        >
          Masuk
        </button>
        <button
          type="button"
          onclick={() => (historyFilters.type = 'transfer')}
          class="px-2.5 py-1 rounded-full transition-colors cursor-pointer {historyFilters.type === 'transfer' ? 'bg-surface shadow text-on-surface' : 'text-on-surface-variant/70'}"
        >
          Transfer
        </button>
      </div>
    </div>
  </div>

  <!-- Transactions Grouped by Date -->
  <div class="space-y-6">
    {#if isLoading}
      {#each [1, 2, 3] as _}
        <div class="space-y-2">
          <div class="h-4 w-32 skeleton-wave rounded"></div>
          <div class="h-16 skeleton-wave rounded-2xl"></div>
        </div>
      {/each}
    {:else if groupedTransactions.length > 0}
      {#each groupedTransactions as group (group.date)}
        <div class="space-y-2.5">
          <!-- Date Header -->
          <div class="flex justify-between items-center px-1">
            <span class="text-xs font-bold text-on-surface-variant/70 uppercase tracking-wider">
              {group.displayDate}
            </span>
            {#if group.totalExpense > 0}
              <span class="text-[11px] font-semibold text-error/80">
                -Rp {group.totalExpense.toLocaleString('id-ID')}
              </span>
            {/if}
          </div>

          <!-- Items in group -->
          <div class="space-y-2">
            {#each group.items as trx (trx.id)}
              {@const txType = resolveTxType(trx)}
              {@const isIncome = txType === 'income'}
              {@const isTransfer = txType === 'transfer'}
              {@const absoluteAmountStr = txAbsAmount(trx).toLocaleString('id-ID')}
              {@const fromWalletName = appStore.walletMap.get(trx.wallet_id)?.name}
              {@const toWalletName = trx.to_wallet_id ? appStore.walletMap.get(trx.to_wallet_id)?.name : undefined}
              {@const transferLabel = fromWalletName && toWalletName ? `${fromWalletName} → ${toWalletName}` : 'Transfer antar dompet'}
              <TransactionItem
                id={trx.id}
                icon={isTransfer ? 'swap_horiz' : trx.category?.icon || 'payments'}
                category={isTransfer ? 'Transfer' : trx.category?.name || 'Tanpa Kategori'}
                vendor={isTransfer
                  ? trx.note ? `${transferLabel} • ${trx.note}` : transferLabel
                  : appStore.wallets.length > 1 && fromWalletName
                    ? `${fromWalletName}${trx.note ? ` • ${trx.note}` : ''}`
                    : trx.note || 'Transaksi biasa'}
                amount={isTransfer
                  ? `Rp ${absoluteAmountStr}`
                  : isIncome
                    ? `+ Rp ${absoluteAmountStr}`
                    : `- Rp ${absoluteAmountStr}`}
                date={new Date(trx.date).toLocaleDateString('id-ID', { day: '2-digit', month: 'short' })}
                {isIncome}
                {isTransfer}
                iconColorClass={isTransfer ? 'text-on-surface-variant' : isIncome ? 'text-secondary' : 'text-primary'}
                onEdit={() => handleEdit(trx.id)}
                onDelete={() => handleDelete(trx.id)}
              />
            {/each}
          </div>
        </div>
      {/each}

      <!-- Infinite Scroll Trigger -->
      {#if hasMore}
        <div class="text-center pt-4">
          <button
            type="button"
            onclick={loadMore}
            disabled={isLoadingMore}
            class="px-6 py-2.5 rounded-full bg-surface-container-high hover:bg-surface-container-highest text-xs font-bold text-on-surface transition-all cursor-pointer disabled:opacity-50"
          >
            {isLoadingMore ? 'Memuat lebih banyak...' : 'Muat Lebih Banyak'}
          </button>
        </div>
      {/if}
    {:else}
      <div class="flex flex-col items-center justify-center py-16 gap-3 text-center">
        <div class="w-14 h-14 rounded-2xl bg-surface-container-high flex items-center justify-center">
          <span class="material-symbols-outlined text-on-surface-variant/30 text-3xl">filter_alt_off</span>
        </div>
        <div>
          <p class="font-headline font-bold text-sm text-on-surface">Tidak ada transaksi ditemukan</p>
          <p class="text-xs text-on-surface-variant/60 mt-1">Coba sesuaikan kata kunci atau filter tanggal Anda</p>
        </div>
      </div>
    {/if}
  </div>
</main>

<BottomNavBar />
