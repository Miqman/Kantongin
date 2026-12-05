import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { transactionSchema } from '$lib/schemas/transaction';
import { resolveTxType, txAbsAmount } from '$lib/wallet-helpers';

export const PUT: RequestHandler = async (event) => {
  try {
    const user = event.locals.user;
    if (!user) {
      return json({ error: 'Unauthorized' }, { status: 401 });
    }

    const { id } = event.params;
    if (!id) {
      return json({ error: 'ID is required' }, { status: 400 });
    }

    const body = await event.request.json();
    const parsed = transactionSchema.safeParse(body);

    if (!parsed.success) {
      return json(
        { error: 'Validasi gagal', details: parsed.error.flatten().fieldErrors },
        { status: 400 }
      );
    }

    const { amount, category_id, wallet_id, to_wallet_id, note, date } = parsed.data;
    const resolvedType = parsed.data.type ?? (amount < 0 ? 'income' : 'expense');
    const normalizedAmount = Math.abs(amount);

    const { data: transaction, error: dbError } = await event.locals.supabase
      .from('transactions')
      .update({
        type: resolvedType,
        amount: normalizedAmount,
        category_id: resolvedType === 'transfer' ? null : (category_id ?? null),
        wallet_id,
        to_wallet_id: resolvedType === 'transfer' ? (to_wallet_id ?? null) : null,
        note: note ?? '',
        date,
      })
      .eq('id', id)
      .eq('user_id', user.id)
      .select('*, category:categories(*)')
      .single();

    if (dbError) {
      console.error('[/api/transactions/[id] PUT] DB Error:', dbError);
      return json({ error: 'Gagal memperbarui transaksi' }, { status: 500 });
    }

    if (!transaction) {
      return json({ error: 'Not found or forbidden' }, { status: 404 });
    }

    return json({
      ...transaction,
      type: resolveTxType(transaction),
      amount: txAbsAmount(transaction),
    });
  } catch (err) {
    console.error('[/api/transactions/[id] PUT] Server Error:', err);
    return json({ error: 'Internal Server Error' }, { status: 500 });
  }
};

export const DELETE: RequestHandler = async (event) => {
  try {
    const user = event.locals.user;
    if (!user) {
      return json({ error: 'Unauthorized' }, { status: 401 });
    }

    const { id } = event.params;
    if (!id) {
      return json({ error: 'ID is required' }, { status: 400 });
    }

    const { error: dbError } = await event.locals.supabase
      .from('transactions')
      .delete()
      .eq('id', id)
      .eq('user_id', user.id);

    if (dbError) {
      console.error('[/api/transactions/[id] DELETE] DB Error:', dbError);
      return json({ error: 'Gagal menghapus transaksi' }, { status: 500 });
    }

    return json({ success: true });
  } catch (err) {
    console.error('[/api/transactions/[id] DELETE] Server Error:', err);
    return json({ error: 'Internal Server Error' }, { status: 500 });
  }
};
