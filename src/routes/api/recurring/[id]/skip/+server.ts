import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { computeNextRecurringDate } from '$lib/recurring';

export const POST: RequestHandler = async (event) => {
  try {
    const user = event.locals.user;
    if (!user) {
      return json({ error: 'Unauthorized' }, { status: 401 });
    }

    const { id } = event.params;
    if (!id) {
      return json({ error: 'ID wajib diisi' }, { status: 400 });
    }

    const body = await event.request.json().catch(() => ({}));
    const expectedNextDate: string | undefined =
      typeof body?.expected_next_date === 'string' ? body.expected_next_date.slice(0, 10) : undefined;

    const { data: rule, error: fetchErr } = await event.locals.supabase
      .from('recurring_rules')
      .select('*, category:categories(*)')
      .eq('id', id)
      .eq('user_id', user.id)
      .single();

    if (fetchErr || !rule) {
      return json({ error: 'Jadwal berulang tidak ditemukan' }, { status: 404 });
    }

    const periodDate = String(rule.next_date).slice(0, 10);
    if (expectedNextDate && expectedNextDate !== periodDate) {
      return json({
        alreadyProcessed: true,
        rule: { ...rule, amount: Number(rule.amount) || 0, note: rule.note ?? '' },
      });
    }

    const nextDate = computeNextRecurringDate(periodDate, Number(rule.day_of_month));

    const { data: updatedRule, error: updErr } = await event.locals.supabase
      .from('recurring_rules')
      .update({ next_date: nextDate })
      .eq('id', rule.id)
      .eq('user_id', user.id)
      .eq('next_date', periodDate)
      .select('*, category:categories(*)')
      .maybeSingle();

    if (updErr) {
      console.error('[/api/recurring/[id]/skip POST] Update Error:', updErr);
      return json({ error: 'Gagal melewati jadwal berulang' }, { status: 500 });
    }

    const finalRule = updatedRule ?? { ...rule, next_date: nextDate };
    return json({
      alreadyProcessed: !updatedRule,
      rule: { ...finalRule, amount: Number(finalRule.amount) || 0, note: finalRule.note ?? '' },
    });
  } catch (err) {
    console.error('[/api/recurring/[id]/skip POST] Server Error:', err);
    return json({ error: 'Internal Server Error' }, { status: 500 });
  }
};
