<script lang="ts">
  import { appStore } from '$lib/stores/app.svelte';
  import { toast } from '$lib/stores/toast.svelte';
  import type { ParsedTransaction } from '$lib/types';

  interface Props {
    open: boolean;
    result: ParsedTransaction | null;
    isLoading: boolean;
    error: string | null;
    parseSource?: 'local' | 'ai';
    onClose: () => void;
    onEditInForm?: (prefill: {
      amount: string;
      categoryId: string;
      walletId?: string;
      note: string;
      date: string;
      transactionType: 'expense' | 'income';
    }) => void;
  }

  let {
    open = $bindable(false),
    result,
    isLoading,
    error,
    parseSource = 'ai',
    onClose,
    onEditInForm,
  }: Props = $props();

  let saveMode = $state<'total' | 'items'>('total');
  let selectedCategory = $state('');
  let selectedWallet = $state('');
  let isSaving = $state(false);
  let lastResult = $state<ParsedTransaction | null>(null);

  function matchCategory(
    hint: string | null,
    categories: { id: string; name: string }[],
    fallback: string
  ): string {
    if (!hint || categories.length === 0) return fallback;
    const lower = hint.toLowerCase().trim();

    // 1. Exact match
    const exact = categories.find((c) => c.name.toLowerCase() === lower);
    if (exact) return exact.id;

    // 2. Substring match
    const substring = categories.find(
      (c) => c.name.toLowerCase().includes(lower) || lower.includes(c.name.toLowerCase())
    );
    if (substring) return substring.id;

    // 3. Word-level match (e.g. "makanan" / "minuman" matching "Makan & Minum")
    const wordMatch = categories.find((c) => {
      const catWords = c.name.toLowerCase().split(/[ &,/]+/);
      return catWords.some(
        (word) => word.length >= 3 && (lower.includes(word) || word.includes(lower))
      );
    });
    if (wordMatch) return wordMatch.id;

    // 4. Semantic keywords (maps food/drinks, transport, bills, etc.)
    const semanticMap: Record<string, string[]> = {
      makan: ['kopi', 'makan', 'minum', 'snack', 'cafe', 'resto', 'sarapan', 'siang', 'malam', 'food', 'drink', 'beverage', 'kuliner', 'jajan'],
      transport: ['bensin', 'ojek', 'gojek', 'grab', 'parkir', 'tol', 'kereta', 'bus', 'angkot', 'taksi', 'bbm', 'pertalite', 'pertamax'],
      belanja: ['shopee', 'tokopedia', 'baju', 'celana', 'sepatu', 'tas', 'supermarket', 'mall', 'indomaret', 'alfamart', 'sembako'],
      tagihan: ['listrik', 'pln', 'air', 'pdam', 'wifi', 'indihome', 'pulsa', 'kuota', 'bpjs', 'pajak', 'sewa', 'kontrakan', 'cicilan'],
      hiburan: ['nonton', 'bioskop', 'game', 'steam', 'netflix', 'spotify', 'karaoke', 'wisata', 'liburan'],
      gaji: ['gaji', 'bonus', 'thr', 'upah', 'salary', 'payroll', 'pendapatan', 'omset'],
    };

    for (const [key, keywords] of Object.entries(semanticMap)) {
      if (keywords.some((kw) => lower.includes(kw))) {
        const found = categories.find((c) => c.name.toLowerCase().includes(key));
        if (found) return found.id;
      }
    }

    return fallback;
  }

  let defaultCatId = $derived(
    appStore.categories.length > 0
      ? matchCategory(result?.category_hint ?? null, appStore.categories, appStore.categories[0].id)
      : ''
  );

  $effect(() => {
    if (open && result && result !== lastResult) {
      lastResult = result;
      selectedCategory = defaultCatId;
      selectedWallet = appStore.primaryWalletId;
    }
    if (!open) {
      lastResult = null;
      selectedCategory = '';
      selectedWallet = '';
    }
  });

  async function handleSaveTotal() {
    if (!result || result.amount == null) return;
    isSaving = true;
    try {
      const type = result.transaction_type ?? (result.amount < 0 ? 'income' : 'expense');
      const catId = selectedCategory || appStore.categories[0]?.id || '';
      const walletId = selectedWallet || appStore.primaryWalletId;

      await appStore.addTransaction({
        type,
        amount: Math.abs(result.amount),
        category_id: catId,
        wallet_id: walletId,
        note: result.note ?? 'Transaksi AI',
        date: result.date ?? new Date().toISOString().slice(0, 10),
      });

      toast.success('Transaksi berhasil disimpan!');
      onClose();
    } catch {
      toast.error('Gagal menyimpan transaksi');
    } finally {
      isSaving = false;
    }
  }

  function handlePrefill() {
    if (!result) return;
    const type = result.transaction_type ?? (result.amount && result.amount < 0 ? 'income' : 'expense');
    const absAmount = result.amount != null ? String(Math.abs(result.amount)) : '';
    const catId = selectedCategory || appStore.categories[0]?.id || '';
    const walletId = selectedWallet || appStore.primaryWalletId;

    onEditInForm?.({
      amount: absAmount,
      categoryId: catId,
      walletId,
      note: result.note ?? '',
      date: result.date ?? new Date().toISOString().slice(0, 10),
      transactionType: type,
    });
    onClose();
  }
</script>

{#if open}
  <div
    class="fixed inset-0 z-[9999] flex items-end sm:items-center justify-center p-0 sm:p-4"
    role="dialog"
    aria-modal="true"
  >
    <!-- Overlay -->
    <button
      type="button"
      aria-label="Tutup modal"
      class="absolute inset-0 bg-black/60 backdrop-blur-sm border-none p-0 cursor-default"
      onclick={onClose}
    ></button>

    <!-- Modal Panel -->
    <div
      class="relative w-full max-w-lg bg-surface rounded-t-3xl sm:rounded-3xl shadow-2xl border border-outline-variant/10 overflow-hidden max-h-[90vh] flex flex-col animate-in slide-in-from-bottom-4 duration-300"
    >
      <!-- Header -->
      <div class="px-6 pt-5 pb-3 border-b border-outline-variant/10 flex justify-between items-center bg-surface/50">
        <div class="flex items-center gap-2">
          <span class="material-symbols-outlined text-primary text-xl">
            {parseSource === 'local' ? 'bolt' : 'auto_awesome'}
          </span>
          <h2 class="font-headline font-bold text-base text-on-surface">
            {parseSource === 'local' ? 'Hasil Parsing Lokal' : 'Hasil Parsing AI'}
          </h2>
          {#if parseSource === 'local' && !isLoading && result}
            <span class="text-[10px] font-bold px-2 py-0.5 rounded-full bg-secondary/10 text-secondary">
              Instan · Non-AI
            </span>
          {/if}
        </div>
        <button
          type="button"
          onclick={onClose}
          aria-label="Tutup"
          class="w-8 h-8 rounded-full flex items-center justify-center hover:bg-surface-container transition-colors text-on-surface-variant cursor-pointer"
        >
          <span class="material-symbols-outlined text-[18px]">close</span>
        </button>
      </div>

      <!-- Content -->
      <div class="p-6 overflow-y-auto space-y-5">
        {#if isLoading}
          <div class="p-8 flex flex-col items-center justify-center gap-4 text-center">
            <span class="material-symbols-outlined text-primary text-4xl animate-spin">progress_activity</span>
            <div>
              <p class="font-headline font-bold text-sm text-on-surface">Memproses data dengan AI...</p>
              <p class="text-xs text-on-surface-variant mt-1">Mengekstrak nominal, tanggal, dan kategori transaksi</p>
            </div>
          </div>
        {:else if error}
          <div class="p-4 rounded-2xl bg-error/10 text-error text-sm font-medium flex items-center gap-3">
            <span class="material-symbols-outlined text-lg">error</span>
            <p>{error}</p>
          </div>
        {:else if result}
          <!-- Amount Box -->
          <div class="p-5 rounded-2xl bg-surface-container-low border border-outline-variant/10 text-center space-y-1">
            <div class="flex items-center justify-center gap-2">
              <p class="text-[10px] font-semibold text-on-surface-variant uppercase tracking-wider">Total Terdeteksi</p>
              <span
                class="text-[10px] font-bold px-2 py-0.5 rounded-full {result.transaction_type === 'income'
                  ? 'bg-secondary/10 text-secondary'
                  : 'bg-primary/10 text-primary'}"
              >
                {result.transaction_type === 'income' ? 'Pemasukan' : 'Pengeluaran'}
              </span>
            </div>
            <p class="font-headline text-3xl font-extrabold text-on-surface amount-badge">
              Rp {Math.abs(result.amount ?? 0).toLocaleString('id-ID')}
            </p>
            {#if result.date}
              <p class="text-xs text-on-surface-variant/70 font-medium">
                Tanggal: {result.date}
              </p>
            {/if}
          </div>

          <!-- Note -->
          {#if result.note}
            <div class="space-y-1.5">
              <span class="text-[10px] font-semibold text-on-surface-variant uppercase tracking-wider block">
                Catatan
              </span>
              <div class="p-3.5 rounded-xl bg-surface-container text-sm text-on-surface">
                {result.note}
              </div>
            </div>
          {/if}

          <!-- Category Selection -->
          <div class="space-y-1.5">
            <label for="modal-category-select" class="text-[10px] font-semibold text-on-surface-variant uppercase tracking-wider block">
              Pilih Kategori
            </label>
            <select
              id="modal-category-select"
              bind:value={selectedCategory}
              class="w-full bg-surface-container rounded-xl p-3 text-sm text-on-surface font-medium outline-none border border-outline-variant/10 focus:ring-2 focus:ring-primary/20"
            >
              {#each appStore.categories as cat}
                <option value={cat.id}>{cat.name}</option>
              {/each}
            </select>
          </div>

          <!-- Wallet Selection -->
          {#if appStore.activeWallets.length > 0}
            <div class="space-y-1.5">
              <label for="modal-wallet-select" class="text-[10px] font-semibold text-on-surface-variant uppercase tracking-wider block">
                Pilih Dompet
              </label>
              <select
                id="modal-wallet-select"
                bind:value={selectedWallet}
                class="w-full bg-surface-container rounded-xl p-3 text-sm text-on-surface font-medium outline-none border border-outline-variant/10 focus:ring-2 focus:ring-primary/20"
              >
                {#each appStore.activeWallets as w}
                  <option value={w.id}>{w.name}</option>
                {/each}
              </select>
            </div>
          {/if}
        {/if}
      </div>

      <!-- Footer Buttons -->
      {#if !isLoading && result}
        <div class="px-6 py-4 border-t border-outline-variant/10 bg-surface/50 flex gap-3">
          <button
            type="button"
            onclick={handlePrefill}
            class="flex-1 py-3 rounded-2xl border border-outline-variant/30 text-on-surface font-semibold text-sm hover:bg-surface-container transition-all cursor-pointer"
          >
            Edit di Form
          </button>
          <button
            type="button"
            onclick={handleSaveTotal}
            disabled={isSaving}
            class="flex-1 py-3 rounded-2xl bg-primary text-on-primary font-semibold text-sm hover:opacity-90 active:scale-95 transition-all shadow-md cursor-pointer flex items-center justify-center gap-2"
          >
            {#if isSaving}
              <span class="material-symbols-outlined text-base animate-spin">progress_activity</span>
            {/if}
            Simpan Sekarang
          </button>
        </div>
      {/if}
    </div>
  </div>
{/if}

