import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { computeFinancialSummary } from '$lib/wallet-helpers';
import { computeCategorySpendMap } from '$lib/budget-helpers';

export const GET: RequestHandler = async (event) => {
  try {
    const user = event.locals.user;
    if (!user) {
      return json({ error: 'Unauthorized' }, { status: 401 });
    }

    const searchParams = event.url.searchParams;
    const startDate = searchParams.get('start_date');
    const endDate = searchParams.get('end_date');
    const prevStartDate = searchParams.get('prev_start_date');
    const prevEndDate = searchParams.get('prev_end_date');
    const todayStr = searchParams.get('today') ?? '';

    if (!startDate || !endDate) {
      return json({ error: 'start_date and end_date are required' }, { status: 400 });
    }

    // Kecualikan transfer dari agregasi income/expense; sertakan initial_balance dompet untuk totalDanaAllTime
    const [allTimeRes, monthRes, prevRes, walletsRes] = await Promise.all([
      event.locals.supabase
        .from('transactions')
        .select('amount, type, to_wallet_id')
        .eq('user_id', user.id),
      event.locals.supabase
        .from('transactions')
        .select('amount, type, date, to_wallet_id, category_id')
        .eq('user_id', user.id)
        .gte('date', startDate)
        .lte('date', endDate),
      prevStartDate && prevEndDate
        ? event.locals.supabase
            .from('transactions')
            .select('amount, type, to_wallet_id')
            .eq('user_id', user.id)
            .gte('date', prevStartDate)
            .lte('date', prevEndDate)
        : Promise.resolve({ data: [] }),
      event.locals.supabase
        .from('wallets')
        .select('id, name, kind, initial_balance, is_archived')
        .eq('user_id', user.id),
    ]);

    const monthRows = monthRes.data ?? [];
    const summary = computeFinancialSummary(
      allTimeRes.data ?? [],
      monthRows,
      prevRes.data ?? [],
      todayStr,
      walletsRes.data ?? []
    );

    const categorySpend = computeCategorySpendMap(monthRows);

    return json({
      ...summary,
      categorySpend,
    });
  } catch (err) {
    console.error('[/api/transactions/summary GET] Server Error:', err);
    return json({ error: 'Internal Server Error' }, { status: 500 });
  }
};
