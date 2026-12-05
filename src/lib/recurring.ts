// ── Helper Transaksi Berulang (Pure, dipakai bersama client & server) ─────────

export interface RecurringRuleLike {
  id: string;
  wallet_id: string;
  category_id: string;
  type: 'income' | 'expense';
  amount: number;
  note?: string | null;
  day_of_month: number;
  next_date: string; // YYYY-MM-DD
  is_active: boolean;
}

const pad2 = (n: number) => String(n).padStart(2, '0');

/**
 * Mengembalikan tanggal "hari ini" sesuai zona waktu lokal pengguna (YYYY-MM-DD),
 * bukan UTC server.
 */
export function getLocalTodayISO(now: Date = new Date()): string {
  return `${now.getFullYear()}-${pad2(now.getMonth() + 1)}-${pad2(now.getDate())}`;
}

/**
 * Jumlah hari pada bulan (monthIndex0: 0 = Januari, 11 = Desember).
 */
export function daysInMonth(year: number, monthIndex0: number): number {
  return new Date(year, monthIndex0 + 1, 0).getDate();
}

/**
 * Membentuk tanggal YYYY-MM-DD dengan clamping bila dayOfMonth (29–31) melebihi
 * jumlah hari pada bulan tujuan.
 */
export function buildClampedDateISO(year: number, monthIndex0: number, dayOfMonth: number): string {
  const validDay = Math.max(1, Math.min(31, Math.floor(dayOfMonth)));
  const maxDay = daysInMonth(year, monthIndex0);
  const actualDay = Math.min(validDay, maxDay);
  return `${year}-${pad2(monthIndex0 + 1)}-${pad2(actualDay)}`;
}

/**
 * Memajukan `currentNextDate` (YYYY-MM-DD) sebanyak 1 bulan kalender sambil
 * mempertahankan `originalDayOfMonth` (misal: 2026-01-31 -> 2026-02-28 -> 2026-03-31).
 */
export function computeNextRecurringDate(
  currentNextDate: string,
  originalDayOfMonth: number
): string {
  const clean = currentNextDate.slice(0, 10);
  const parts = clean.split('-').map(Number);
  if (parts.length !== 3 || parts.some((n) => Number.isNaN(n))) {
    throw new Error(`Format tanggal tidak valid: ${currentNextDate}`);
  }
  const [year, month1] = parts;
  let nextYear = year;
  let nextMonth0 = month1; // (month1 - 1) + 1
  if (nextMonth0 > 11) {
    nextMonth0 = 0;
    nextYear += 1;
  }
  return buildClampedDateISO(nextYear, nextMonth0, originalDayOfMonth);
}

/**
 * Menghitung `next_date` awal saat pengguna membuat jadwal baru berdasarkan
 * `dayOfMonth` dan tanggal lokal hari ini.
 */
export function computeInitialNextDate(
  dayOfMonth: number,
  todayISO: string = getLocalTodayISO()
): string {
  const [year, month1] = todayISO.slice(0, 10).split('-').map(Number);
  const thisMonthCandidate = buildClampedDateISO(year, month1 - 1, dayOfMonth);
  if (thisMonthCandidate >= todayISO.slice(0, 10)) {
    return thisMonthCandidate;
  }
  return computeNextRecurringDate(thisMonthCandidate, dayOfMonth);
}

/**
 * Mengembalikan jadwal aktif yang jatuh tempo (`next_date <= todayISO`),
 * diurutkan dari yang paling lama jatuh tempo.
 * Satu jadwal menghasilkan 1 item untuk periode `next_date` tertua;
 * setelah dikonfirmasi atau dilewati, `next_date` maju 1 bulan sehingga
 * jadwal yang terlewat beberapa bulan tetap muncul satu per periode.
 */
export function getDueRecurringRules<T extends RecurringRuleLike>(
  rules: T[],
  todayISO: string = getLocalTodayISO()
): T[] {
  const today = todayISO.slice(0, 10);
  return rules
    .filter((r) => r.is_active && r.next_date.slice(0, 10) <= today)
    .sort((a, b) => a.next_date.localeCompare(b.next_date));
}

/**
 * Menyaring rule berulang lokal agar tidak menduplikasi rule yang sudah ada di server
 * saat migrasi mode tamu ke cloud.
 */
export function planRecurringMigration(
  localRules: RecurringRuleLike[],
  serverRules: RecurringRuleLike[],
  walletIdMap: Map<string, string>,
  categoryIdMap: Map<string, string>,
  fallbackWalletId: string
): Array<Omit<RecurringRuleLike, 'id'>> {
  const makeKey = (r: Omit<RecurringRuleLike, 'id'>) =>
    [
      r.wallet_id,
      r.category_id,
      r.type,
      Number(r.amount),
      r.day_of_month,
      (r.note ?? '').trim().toLowerCase(),
    ].join('::');

  const existing = new Set<string>(serverRules.map((r) => makeKey(r)));
  const toCreate: Array<Omit<RecurringRuleLike, 'id'>> = [];

  for (const r of localRules) {
    const mapped: Omit<RecurringRuleLike, 'id'> = {
      wallet_id: walletIdMap.get(r.wallet_id) ?? fallbackWalletId,
      category_id: categoryIdMap.get(r.category_id) ?? r.category_id,
      type: r.type,
      amount: Math.abs(Number(r.amount)),
      note: r.note ?? '',
      day_of_month: r.day_of_month,
      next_date: r.next_date.slice(0, 10),
      is_active: Boolean(r.is_active),
    };
    const key = makeKey(mapped);
    if (existing.has(key)) continue;
    existing.add(key);
    toCreate.push(mapped);
  }

  return toCreate;
}
