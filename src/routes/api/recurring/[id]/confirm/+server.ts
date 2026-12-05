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

    // Proteksi klik ganda / request ulang untuk periode yang sudah maju
    if (expectedNextDate && expectedNextDate !== periodDate) {
      return json({
        alreadyProcessed: true,
        rule: { ...rule, amount: Number(rule.amount) || 0, note: rule.note ?? '' },
      });
    }

    const nextDate = computeNextRecurringDate(periodDate, Number(rule.day_of_month));

    // Insert transaksi dilindungi constraint unik (recurring_id, recurring_date)
    const { data: createdTx, error: txErr } = await event.locals.supabase
      .from('transactions')
      .insert({
        user_id: user.id,
        wallet_id: rule.wallet_id,
        to_wallet_id: null,
        category_id: rule.category_id,
        type: rule.type,
        amount: Math.abs(Number(rule.amount)),
        note: rule.note ?? '',
        date: periodDate,
        recurring_id: rule.id,
        recurring_date: periodDate,
      })
      .select('*, category:categories(*)')
      .single();

    const isDuplicate = txErr?.code === '23505';
    if (txErr && !isDuplicate) {
      console.error('[/api/recurring/[id]/confirm POST] Insert Tx Error:', txErr);
      return json({ error: 'Gagal mencatat transaksi berulang' }, { status: 500 });
    }

    // Majukan next_date secara kondisional agar hanya maju 1 periode
    const { data: updatedRule, error: updErr } = await event.locals.supabase
      .from('recurring_rules')
      .update({ next_date: nextDate })
      .eq('id', rule.id)
      .eq('user_id', user.id)
      .eq('next_date', periodDate)
      .select('*, category:categories(*)')
      .maybeSingle();

    if (updErr) {
      console.error('[/api/recurring/[id]/confirm POST] Update Rule Error:', updErr);
      return json({ error: 'Transaksi tercatat, tetapi gagal memajukan jadwal' }, { status: 500 });
    }

    const finalRule = updatedRule ?? { ...rule, next_date: nextDate };
    return json({
      alreadyProcessed: isDuplicate,
      transaction: createdTx ?? null,
      rule: { ...finalRule, amount: Number(finalRule.amount) || 0, note: finalRule.note ?? '' },
    });
  } catch (err) {
    console.error('[/api/recurring/[id]/confirm POST] Server Error:', err);
    return json({ error: 'Internal Server Error' }, { status: 500 });
  }
};
