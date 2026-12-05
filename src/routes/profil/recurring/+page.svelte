<script lang="ts">
  import { appStore } from '$lib/stores/app.svelte';
  import { toast } from '$lib/stores/toast.svelte';
  import { formatNumber } from '$lib/utils';
  import { computeInitialNextDate, getLocalTodayISO } from '$lib/recurring';
  import TopAppBar from '$lib/components/common/TopAppBar.svelte';
  import BottomNavBar from '$lib/components/common/BottomNavBar.svelte';
  import ConfirmDialog from '$lib/components/common/ConfirmDialog.svelte';
  import type { RecurringRule } from '$lib/types';

  let isModalOpen = $state(false);
  let editingRule = $state<RecurringRule | null>(null);
  let deleteTarget = $state<string | null>(null);

  let type = $state<'expense' | 'income'>('expense');
  let amount = $state('');
  let walletId = $state('');
  let categoryId = $state('');
  let note = $state('');
  let dayOfMonth = $state(1);
  let nextDate = $state(computeInitialNextDate(1, getLocalTodayISO()));
  let isSubmitting = $state(false);

  function formatDateId(iso: string): string {
    const [y, m, d] = iso.slice(0, 10).split('-').map(Number);
    return new Date(y, m - 1, d).toLocaleDateString('id-ID', {
      day: 'numeric',
      month: 'short',
      year: 'numeric',
    });
  }

  function handleOpenModal(rule: RecurringRule | null = null) {
    if (rule) {
      editingRule = rule;
      type = rule.type;
      amount = String(Math.abs(Number(rule.amount)));
      walletId = rule.wallet_id;
      categoryId = rule.category_id;
      note = rule.note || '';
      dayOfMonth = rule.day_of_month;
      nextDate = rule.next_date.slice(0, 10);
    } else {
      editingRule = null;
      type = 'expense';
      amount = '';
      walletId = appStore.primaryWalletId;
      categoryId = appStore.categories[0]?.id ?? '';
      note = '';
      dayOfMonth = new Date().getDate();
      nextDate = computeInitialNextDate(dayOfMonth, getLocalTodayISO());
    }
    isModalOpen = true;
  }

  function handleDayChange(newDay: number) {
    dayOfMonth = newDay;
    if (!editingRule) {
      nextDate = computeInitialNextDate(newDay, getLocalTodayISO());
    }
  }

  function handleAmountInput(e: Event) {
    const target = e.target as HTMLInputElement;
    amount = target.value.replace(/\D/g, '');
  }

  async function handleSave(e: SubmitEvent) {
    e.preventDefault();
    const numericAmount = Number(amount);
    if (!numericAmount || numericAmount <= 0 || !walletId || !categoryId) {
      toast.error('Lengkapi nominal, dompet, dan kategori terlebih dahulu');
      return;
    }

    isSubmitting = true;
    try {
      const payload = {
        type,
        amount: numericAmount,
        wallet_id: walletId,
        category_id: categoryId,
        note: note.trim(),
        day_of_month: dayOfMonth,
        next_date: nextDate,
      };
      if (editingRule) {
        await appStore.updateRecurringRule(editingRule.id, payload);
        toast.success('Jadwal berulang diperbarui');
      } else {
        await appStore.addRecurringRule(payload);
        toast.success('Jadwal berulang ditambahkan');
      }
      isModalOpen = false;
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Gagal menyimpan jadwal berulang');
    } finally {
      isSubmitting = false;
    }
  }

  async function handleToggleActive(rule: RecurringRule) {
    try {
      await appStore.updateRecurringRule(rule.id, { is_active: !rule.is_active });
      toast.success(rule.is_active ? 'Jadwal dijeda' : 'Jadwal diaktifkan kembali');
    } catch {
      toast.error('Gagal mengubah status jadwal');
    }
  }

  async function confirmDelete() {
    if (!deleteTarget) return;
    try {
      await appStore.deleteRecurringRule(deleteTarget);
      toast.success('Jadwal berulang dihapus');
    } catch {
      toast.error('Gagal menghapus jadwal berulang');
    } finally {
      deleteTarget = null;
    }
  }
</script>

<TopAppBar />

<main class="max-w-2xl mx-auto px-6 pt-8 pb-32 space-y-8">
  <header class="flex items-center justify-between">
    <div>
      <h2 class="font-headline text-2xl font-bold text-on-surface">Transaksi Berulang</h2>
      <p class="text-on-surface-variant text-sm">Pengingat bulanan dengan konfirmasi manual di dasbor</p>
    </div>
    <button
      type="button"
      onclick={() => handleOpenModal()}
      class="w-12 h-12 rounded-2xl bg-primary text-on-primary shadow-lg shadow-primary/20 flex items-center justify-center active:scale-95 transition-transform cursor-pointer"
      aria-label="Tambah Jadwal Berulang"
    >
      <span class="material-symbols-outlined">add</span>
    </button>
  </header>

  {#if appStore.recurringRules.length === 0}
    <div class="p-10 rounded-3xl bg-surface-container-low border border-outline-variant/10 text-center space-y-3">
      <div class="w-12 h-12 rounded-2xl bg-primary/10 text-primary flex items-center justify-center mx-auto">
        <span class="material-symbols-outlined text-2xl">event_repeat</span>
      </div>
      <h3 class="font-headline font-bold text-base text-on-surface">Belum ada jadwal berulang</h3>
      <p class="text-xs text-on-surface-variant max-w-xs mx-auto">
        Tambahkan tagihan bulanan seperti kost, WiFi, langganan, atau gaji agar muncul pengingat saat jatuh tempo.
      </p>
    </div>
  {:else}
    <div class="space-y-3">
      {#each appStore.recurringRules as rule (rule.id)}
        {@const cat = rule.category ?? appStore.categoryMap.get(rule.category_id)}
        {@const wallet = appStore.walletMap.get(rule.wallet_id)}
        {@const isIncome = rule.type === 'income'}
        <div
          class="bg-surface-container-low p-4 rounded-3xl border border-outline-variant/10 flex items-center justify-between gap-3 {rule.is_active ? '' : 'opacity-60'}"
        >
          <div class="flex items-center gap-3.5 min-w-0">
            <div
              class="w-11 h-11 rounded-2xl flex items-center justify-center flex-shrink-0 {isIncome
                ? 'bg-secondary/10 text-secondary'
                : 'bg-primary/10 text-primary'}"
            >
              <span class="material-symbols-outlined">{cat?.icon || 'repeat'}</span>
            </div>
            <div class="min-w-0">
              <div class="flex items-center gap-2">
                <h4 class="font-bold text-on-surface truncate">
                  {rule.note || cat?.name || 'Transaksi Berulang'}
                </h4>
                <span class="text-[10px] font-bold px-2 py-0.5 rounded-full bg-surface-container-high text-on-surface-variant flex-shrink-0">
                  Tgl {rule.day_of_month}
                </span>
              </div>
              <p class="font-headline font-extrabold text-sm mt-0.5 {isIncome ? 'text-secondary' : 'text-on-surface'}">
                {isIncome ? '+' : '-'} Rp {formatNumber(rule.amount)}
              </p>
              <p class="text-[11px] text-on-surface-variant/70 mt-0.5 truncate">
                Berikutnya: {formatDateId(rule.next_date)}
                {#if wallet?.name} · {wallet.name}{/if}
              </p>
            </div>
          </div>

          <div class="flex items-center gap-1 flex-shrink-0">
            <button
              type="button"
              onclick={() => handleToggleActive(rule)}
              class="w-9 h-9 rounded-full hover:bg-surface-container-high text-on-surface-variant transition-colors flex items-center justify-center cursor-pointer"
              title={rule.is_active ? 'Jeda jadwal' : 'Aktifkan jadwal'}
            >
              <span class="material-symbols-outlined text-[19px]">
                {rule.is_active ? 'pause_circle' : 'play_circle'}
              </span>
            </button>
            <button
              type="button"
              onclick={() => handleOpenModal(rule)}
              class="w-9 h-9 rounded-full hover:bg-primary/10 text-primary transition-colors flex items-center justify-center cursor-pointer"
              title="Edit Jadwal"
            >
              <span class="material-symbols-outlined text-[19px]">edit</span>
            </button>
            <button
              type="button"
              onclick={() => (deleteTarget = rule.id)}
              class="w-9 h-9 rounded-full hover:bg-error/10 text-error transition-colors flex items-center justify-center cursor-pointer"
              title="Hapus Jadwal"
            >
              <span class="material-symbols-outlined text-[19px]">delete</span>
            </button>
          </div>
        </div>
      {/each}
    </div>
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
        class="w-full max-w-md bg-surface p-7 rounded-t-[36px] sm:rounded-[36px] shadow-2xl max-h-[90dvh] overflow-y-auto animate-in slide-in-from-bottom duration-300"
        onclick={(e) => e.stopPropagation()}
        role="presentation"
      >
        <div class="w-12 h-1.5 bg-outline-variant/30 rounded-full mx-auto mb-5 sm:hidden"></div>

        <div class="mb-5">
          <h3 class="font-headline text-2xl font-bold">
            {editingRule ? 'Edit Jadwal Berulang' : 'Jadwal Berulang Baru'}
          </h3>
          <p class="text-on-surface-variant text-xs mt-0.5">
            Tanggal 29–31 otomatis menyesuaikan akhir bulan pendek lalu kembali ke tanggal asli
          </p>
        </div>

        <form onsubmit={handleSave} class="space-y-5">
          <div class="flex bg-surface-container-low rounded-full p-1 border border-outline-variant/15">
            <button
              type="button"
              onclick={() => (type = 'expense')}
              class="flex-1 py-2 rounded-full text-xs font-bold transition-all cursor-pointer {type === 'expense' ? 'bg-primary text-on-primary shadow' : 'text-on-surface-variant'}"
            >
              Pengeluaran
            </button>
            <button
              type="button"
              onclick={() => (type = 'income')}
              class="flex-1 py-2 rounded-full text-xs font-bold transition-all cursor-pointer {type === 'income' ? 'bg-secondary text-on-secondary shadow' : 'text-on-surface-variant'}"
            >
              Pemasukan
            </button>
          </div>

          <div class="space-y-1.5">
            <label for="rec-amount" class="font-label text-xs uppercase tracking-widest text-on-surface-variant/80 ml-1 block">
              Nominal (Rp)
            </label>
            <input
              id="rec-amount"
              type="text"
              inputmode="numeric"
              value={amount ? Number(amount).toLocaleString('id-ID') : ''}
              oninput={handleAmountInput}
              placeholder="0"
              required
              class="w-full bg-surface-container-low p-3.5 rounded-2xl border border-outline-variant/10 outline-none font-headline font-bold text-lg"
            />
          </div>

          <div class="grid grid-cols-2 gap-3">
            <div class="space-y-1.5">
              <label for="rec-wallet" class="font-label text-xs uppercase tracking-widest text-on-surface-variant/80 ml-1 block">
                Dompet
              </label>
              <select
                id="rec-wallet"
                bind:value={walletId}
                class="w-full bg-surface-container-low p-3 rounded-2xl border border-outline-variant/10 text-sm font-semibold outline-none"
              >
                {#each appStore.activeWallets as w (w.id)}
                  <option value={w.id}>{w.name}</option>
                {/each}
              </select>
            </div>

            <div class="space-y-1.5">
              <label for="rec-category" class="font-label text-xs uppercase tracking-widest text-on-surface-variant/80 ml-1 block">
                Kategori
              </label>
              <select
                id="rec-category"
                bind:value={categoryId}
                class="w-full bg-surface-container-low p-3 rounded-2xl border border-outline-variant/10 text-sm font-semibold outline-none"
              >
                {#each appStore.categories as c (c.id)}
                  <option value={c.id}>{c.name}</option>
                {/each}
              </select>
            </div>
          </div>

          <div class="grid grid-cols-2 gap-3">
            <div class="space-y-1.5">
              <label for="rec-day" class="font-label text-xs uppercase tracking-widest text-on-surface-variant/80 ml-1 block">
                Tanggal Tiap Bulan
              </label>
              <select
                id="rec-day"
                value={dayOfMonth}
                onchange={(e) => handleDayChange(Number((e.target as HTMLSelectElement).value))}
                class="w-full bg-surface-container-low p-3 rounded-2xl border border-outline-variant/10 text-sm font-semibold outline-none"
              >
                {#each Array.from({ length: 31 }, (_, i) => i + 1) as d}
                  <option value={d}>Tanggal {d}</option>
                {/each}
              </select>
            </div>

            <div class="space-y-1.5">
              <label for="rec-next-date" class="font-label text-xs uppercase tracking-widest text-on-surface-variant/80 ml-1 block">
                Jatuh Tempo Berikutnya
              </label>
              <input
                id="rec-next-date"
                type="date"
                bind:value={nextDate}
                required
                class="w-full bg-surface-container-low p-3 rounded-2xl border border-outline-variant/10 text-sm font-medium outline-none"
              />
            </div>
          </div>

          <div class="space-y-1.5">
            <label for="rec-note" class="font-label text-xs uppercase tracking-widest text-on-surface-variant/80 ml-1 block">
              Catatan
            </label>
            <input
              id="rec-note"
              type="text"
              bind:value={note}
              placeholder="Misal: Sewa Kost, Internet, Gaji Bulanan"
              maxlength={255}
              class="w-full bg-surface-container-low p-3.5 rounded-2xl border border-outline-variant/10 text-sm outline-none"
            />
          </div>

          <div class="flex gap-3 pt-2">
            <button
              type="button"
              onclick={() => (isModalOpen = false)}
              class="px-5 py-3 rounded-full text-sm font-bold text-on-surface-variant hover:bg-surface-container transition-colors cursor-pointer"
            >
              Batal
            </button>
            <button
              type="submit"
              disabled={isSubmitting}
              class="flex-1 py-3 rounded-full bg-primary text-on-primary font-headline font-bold text-sm shadow-md active:scale-98 transition-all disabled:opacity-50 cursor-pointer"
            >
              {isSubmitting ? 'Menyimpan...' : 'Simpan Jadwal'}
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
  title="Hapus Jadwal Berulang?"
  message="Transaksi yang sudah tercatat sebelumnya tidak akan terhapus."
  confirmLabel="Ya, Hapus"
  cancelLabel="Batal"
/>
