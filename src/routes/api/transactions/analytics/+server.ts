import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import {
  computeCycleAnalysis,
  getSixCycleRanges,
  type AnalyticsCategoryLike,
  type AnalyticsTxLike,
} from '$lib/analytics';

const PAGE_CHUNK = 1000;
const MAX_CHUNKS = 20; // Hingga 20.000 baris untuk rentang 6 siklus

export const GET: RequestHandler = async (event) => {
  try {
    const user = event.locals.user;
    if (!user) {
      return json({ error: 'Unauthorized' }, { status: 401 });
    }

    const sp = event.url.searchParams;
    const paydayParam = Number(sp.get('payday') ?? 27);
    const payday = Math.max(1, Math.min(31, Number.isFinite(paydayParam) ? Math.floor(paydayParam) : 27));

    const offsetParam = Number(sp.get('offset') ?? 0);
    const offset = Math.max(0, Math.min(60, Number.isFinite(offsetParam) ? Math.floor(offsetParam) : 0));

    const todayParam = sp.get('today');
    const nowISO =
      todayParam && /^\d{4}-\d{2}-\d{2}$/.test(todayParam)
        ? todayParam
        : new Date().toISOString().slice(0, 10);

    const sixCycles = getSixCycleRanges(nowISO, payday, offset);
    const rangeStart = sixCycles[0].start;
    const rangeEnd = sixCycles[5].end;

    // Ambil seluruh transaksi non-transfer dalam rentang 6 siklus (tidak terbatasi 50 transaksi)
    const allTransactions: AnalyticsTxLike[] = [];
    for (let page = 0; page < MAX_CHUNKS; page++) {
      const from = page * PAGE_CHUNK;
      const to = from + PAGE_CHUNK - 1;

      const { data: rows, error: txErr } = await event.locals.supabase
        .from('transactions')
        .select('id, type, amount, category_id, wallet_id, to_wallet_id, note, date, category:categories(id, name, icon, color)')
        .eq('user_id', user.id)
        .neq('type', 'transfer')
        .gte('date', rangeStart)
        .lte('date', rangeEnd)
        .order('date', { ascending: false })
        .range(from, to);

      if (txErr) {
        console.error('[/api/transactions/analytics GET] Tx Error:', txErr);
        return json({ error: 'Gagal memuat data analisis' }, { status: 500 });
      }

      const batch = (rows ?? []) as unknown as AnalyticsTxLike[];
      allTransactions.push(...batch);
      if (batch.length < PAGE_CHUNK) break;
    }

    const { data: catRows, error: catErr } = await event.locals.supabase
      .from('categories')
      .select('id, name, icon, color')
      .or(`user_id.eq.${user.id},user_id.is.null`);

    if (catErr) {
      console.error('[/api/transactions/analytics GET] Cat Error:', catErr);
      return json({ error: 'Gagal memuat kategori analisis' }, { status: 500 });
    }

    const categories: AnalyticsCategoryLike[] = (catRows ?? []) as AnalyticsCategoryLike[];
    const analysis = computeCycleAnalysis(allTransactions, categories, nowISO, payday, offset);

    return json(analysis);
  } catch (err) {
    console.error('[/api/transactions/analytics GET] Server Error:', err);
    return json({ error: 'Internal Server Error' }, { status: 500 });
  }
};
