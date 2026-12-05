<script lang="ts">
  import { appStore } from '$lib/stores/app.svelte';
  import { toast } from '$lib/stores/toast.svelte';
  import { formatNumber } from '$lib/utils';
  import TopAppBar from '$lib/components/common/TopAppBar.svelte';
  import BottomNavBar from '$lib/components/common/BottomNavBar.svelte';
  import ConfirmDialog from '$lib/components/common/ConfirmDialog.svelte';
  import type { Wallet, WalletKind } from '$lib/types';

  const KIND_OPTIONS: Array<{ value: WalletKind; label: string; icon: string }> = [
    { value: 'cash', label: 'Tunai', icon: 'payments' },
    { value: 'bank', label: 'Bank', icon: 'account_balance' },
    { value: 'ewallet', label: 'E-Wallet', icon: 'smartphone' },
  ];

  let isModalOpen = $state(false);
  let editingWallet = $state<Wallet | null>(null);
  let deleteTarget = $state<Wallet | null>(null);

  let name = $state('');
  let kind = $state<WalletKind>('cash');
  let initialBalance = $state('');
  let isSubmitting = $state(false);

  const activeWallets = $derived(appStore.wallets.filter((w) => !w.is_archived));
  const archivedWallets = $derived(appStore.wallets.filter((w) => w.is_archived));
  const totalBalance = $derived(
    appStore.wallets.reduce((sum, w) => sum + Number(w.balance ?? w.initial_balance ?? 0), 0)
  );

  function kindMeta(k: WalletKind) {
    return KIND_OPTIONS.find((opt) => opt.value === k) ?? KIND_OPTIONS[0];
  }

  function handleOpenModal(wallet: Wallet | null = null) {
    if (wallet) {
      editingWallet = wallet;
      name = wallet.name;
      kind = wallet.kind;
      initialBalance = String(Number(wallet.initial_balance || 0));
    } else {
      editingWallet = null;
      name = '';
      kind = 'cash';
      initialBalance = '0';
    }
    isModalOpen = true;
  }

  function handleInitialBalanceInput(e: Event) {
    const target = e.target as HTMLInputElement;
    const isNeg = target.value.trim().startsWith('-');
    const digits = target.value.replace(/\D/g, '');
    initialBalance = digits ? (isNeg ? `-${digits}` : digits) : '';
  }

  async function handleSave(e: SubmitEvent) {
    e.preventDefault();
    if (!name.trim()) {
      toast.error('Nama dompet wajib diisi');
      return;
    }

    const parsedInitial = Number(initialBalance || 0);
    if (!Number.isFinite(parsedInitial)) {
      toast.error('Saldo awal tidak valid');
      return;
    }

    isSubmitting = true;
    try {
      if (editingWallet) {
        await appStore.updateWallet(editingWallet.id, {
          name: name.trim(),
          kind,
          initial_balance: parsedInitial,
        });
        toast.success('Dompet berhasil diperbarui');
      } else {
        await appStore.addWallet({
          name: name.trim(),
          kind,
          initial_balance: parsedInitial,
        });
        toast.success('Dompet berhasil ditambahkan');
      }
      isModalOpen = false;
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Gagal menyimpan dompet');
    } finally {
      isSubmitting = false;
    }
  }

  async function handleToggleArchive(wallet: Wallet) {
    try {
      await appStore.updateWallet(wallet.id, { is_archived: !wallet.is_archived });
      toast.success(wallet.is_archived ? 'Dompet diaktifkan kembali' : 'Dompet diarsipkan');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Gagal mengubah status dompet');
    }
  }

  async function confirmDelete() {
    if (!deleteTarget) return;
    try {
      const res = await appStore.deleteWallet(deleteTarget.id);
      if (res.archived) {
        toast.info('Dompet memiliki transaksi sehingga diarsipkan agar riwayat tetap utuh');
      } else {
        toast.success('Dompet berhasil dihapus');
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Gagal menghapus dompet');
    } finally {
      deleteTarget = null;
    }
  }
</script>

<TopAppBar />

<main class="max-w-2xl mx-auto px-6 pt-8 pb-32 space-y-8">
  <header class="flex items-center justify-between">
    <div>
      <h2 class="font-headline text-2xl font-bold text-on-surface">Kelola Dompet</h2>
      <p class="text-on-surface-variant text-sm">
        Total saldo gabungan: <span class="font-bold text-on-surface">Rp {formatNumber(totalBalance)}</span>
      </p>
    </div>
    <button
      type="button"
      onclick={() => handleOpenModal()}
      class="w-12 h-12 rounded-2xl bg-primary text-on-primary shadow-lg shadow-primary/20 flex items-center justify-center active:scale-95 transition-transform cursor-pointer"
      aria-label="Tambah Dompet"
    >
      <span class="material-symbols-outlined">add</span>
    </button>
  </header>

  <!-- Active Wallets -->
  <section class="space-y-3">
    <h3 class="font-label text-xs uppercase tracking-widest text-on-surface-variant/70 ml-1">
      Dompet Aktif ({activeWallets.length})
    </h3>

    <div class="grid grid-cols-1 gap-3">
      {#each activeWallets as w (w.id)}
        {@const meta = kindMeta(w.kind)}
        <div
          class="bg-surface-container-low p-4 rounded-3xl border border-outline-variant/10 flex items-center justify-between gap-3"
        >
          <div class="flex items-center gap-3.5 min-w-0">
            <div class="w-12 h-12 rounded-2xl bg-primary/10 text-primary flex items-center justify-center flex-shrink-0">
              <span class="material-symbols-outlined">{meta.icon}</span>
            </div>
            <div class="min-w-0">
              <div class="flex items-center gap-2">
                <h4 class="font-bold text-on-surface truncate">{w.name}</h4>
                <span class="text-[10px] px-2 py-0.5 rounded-full bg-surface-container-high text-on-surface-variant font-bold uppercase tracking-tight">
                  {meta.label}
                </span>
              </div>
              <p class="font-headline font-extrabold text-base text-on-surface mt-0.5 amount-badge">
                Rp {formatNumber(w.balance ?? w.initial_balance ?? 0)}
              </p>
              {#if Number(w.initial_balance) !== 0}
                <p class="text-[10px] text-on-surface-variant/60">
                  Saldo awal: Rp {formatNumber(w.initial_balance)}
                </p>
              {/if}
            </div>
          </div>

          <div class="flex items-center gap-1 flex-shrink-0">
            <button
              type="button"
              onclick={() => handleOpenModal(w)}
              class="w-9 h-9 rounded-full hover:bg-primary/10 text-primary transition-colors flex items-center justify-center cursor-pointer"
              title="Edit Dompet"
            >
              <span class="material-symbols-outlined text-[19px]">edit</span>
            </button>
            {#if activeWallets.length > 1}
              <button
                type="button"
                onclick={() => (deleteTarget = w)}
                class="w-9 h-9 rounded-full hover:bg-error/10 text-error transition-colors flex items-center justify-center cursor-pointer"
                title="Hapus / Arsipkan Dompet"
              >
                <span class="material-symbols-outlined text-[19px]">delete</span>
              </button>
            {/if}
          </div>
        </div>
      {/each}
    </div>
  </section>

  <!-- Archived Wallets -->
  {#if archivedWallets.length > 0}
    <section class="space-y-3">
      <h3 class="font-label text-xs uppercase tracking-widest text-on-surface-variant/60 ml-1">
        Diarsipkan ({archivedWallets.length})
      </h3>

      <div class="grid grid-cols-1 gap-3 opacity-75">
        {#each archivedWallets as w (w.id)}
          {@const meta = kindMeta(w.kind)}
          <div
            class="bg-surface-container-low p-4 rounded-3xl border border-outline-variant/10 flex items-center justify-between gap-3"
          >
            <div class="flex items-center gap-3.5 min-w-0">
              <div class="w-11 h-11 rounded-2xl bg-surface-container-high text-on-surface-variant flex items-center justify-center flex-shrink-0">
                <span class="material-symbols-outlined">{meta.icon}</span>
              </div>
              <div class="min-w-0">
                <h4 class="font-bold text-on-surface truncate">{w.name}</h4>
                <p class="font-headline font-bold text-sm text-on-surface-variant amount-badge">
                  Rp {formatNumber(w.balance ?? w.initial_balance ?? 0)}
                </p>
              </div>
            </div>
            <button
              type="button"
              onclick={() => handleToggleArchive(w)}
              class="px-3.5 py-2 rounded-full bg-surface-container-high hover:bg-primary/10 hover:text-primary text-xs font-bold transition-colors cursor-pointer"
            >
              Aktifkan
            </button>
          </div>
        {/each}
      </div>
    </section>
  {/if}

  <!-- Add / Edit Modal -->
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
        <div class="w-12 h-1.5 bg-outline-variant/30 rounded-full mx-auto mb-6 sm:hidden"></div>

        <div class="mb-6">
          <h3 class="font-headline text-2xl font-bold">
            {editingWallet ? 'Edit Dompet' : 'Dompet Baru'}
          </h3>
          <p class="text-on-surface-variant text-sm">
            Atur nama, jenis, dan saldo awal dompet
          </p>
        </div>

        <form onsubmit={handleSave} class="space-y-6">
          <div class="space-y-2">
            <label for="wallet-name-input" class="font-label text-xs uppercase tracking-widest text-on-surface-variant/80 ml-1 block">
              Nama Dompet
            </label>
            <input
              id="wallet-name-input"
              type="text"
              bind:value={name}
              placeholder="Misal: BCA, GoPay, Tunai"
              maxlength={50}
              required
              class="w-full bg-surface-container-low p-4 rounded-2xl border border-outline-variant/10 focus:ring-2 focus:ring-primary/20 outline-none font-medium"
            />
          </div>

          <div class="space-y-2">
            <span class="font-label text-xs uppercase tracking-widest text-on-surface-variant/80 ml-1 block">
              Jenis Dompet
            </span>
            <div class="grid grid-cols-3 gap-2">
              {#each KIND_OPTIONS as opt}
                <button
                  type="button"
                  onclick={() => (kind = opt.value)}
                  class="flex flex-col items-center justify-center gap-1.5 py-3 px-2 rounded-2xl border text-xs font-bold transition-all cursor-pointer {kind === opt.value
                    ? 'bg-primary text-on-primary border-primary shadow-sm'
                    : 'bg-surface-container-low border-outline-variant/10 text-on-surface-variant hover:bg-surface-container'}"
                >
                  <span class="material-symbols-outlined text-lg">{opt.icon}</span>
                  <span>{opt.label}</span>
                </button>
              {/each}
            </div>
          </div>

          <div class="space-y-2">
            <label for="wallet-initial-input" class="font-label text-xs uppercase tracking-widest text-on-surface-variant/80 ml-1 block">
              Saldo Awal (Rp)
            </label>
            <div class="flex items-center gap-2 bg-surface-container-low px-4 py-3.5 rounded-2xl border border-outline-variant/10 focus-within:ring-2 focus-within:ring-primary/20">
              <span class="font-bold text-sm text-on-surface-variant">Rp</span>
              <input
                id="wallet-initial-input"
                type="text"
                inputmode="numeric"
                value={initialBalance ? Number(initialBalance).toLocaleString('id-ID') : ''}
                oninput={handleInitialBalanceInput}
                placeholder="0"
                class="w-full bg-transparent outline-none font-headline font-bold text-lg text-on-surface"
              />
            </div>
          </div>

          <div class="flex gap-3 pt-2">
            <button
              type="button"
              onclick={() => (isModalOpen = false)}
              class="px-5 py-3.5 rounded-full text-sm font-bold text-on-surface-variant hover:bg-surface-container transition-colors cursor-pointer"
            >
              Batal
            </button>
            <button
              type="submit"
              disabled={isSubmitting}
              class="flex-1 py-3.5 rounded-full bg-primary text-on-primary font-headline font-bold text-sm shadow-md active:scale-98 transition-all disabled:opacity-50 cursor-pointer"
            >
              {isSubmitting ? 'Menyimpan...' : 'Simpan Dompet'}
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
  title="Hapus Dompet?"
  message="Jika dompet sudah memiliki transaksi, dompet akan diarsipkan agar riwayat dan saldo tetap aman."
  confirmLabel="Ya, Lanjutkan"
  cancelLabel="Batal"
/>
