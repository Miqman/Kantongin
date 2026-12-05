import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { batchBodySchema } from '$lib/schemas/transaction';
import { rateLimit, getClientIp } from '$lib/server/rate-limit';

export const POST: RequestHandler = async (event) => {
  try {
    const user = event.locals.user;
    if (!user) {
      return json({ error: 'Unauthorized' }, { status: 401 });
    }

    const ip = getClientIp(event);
    const rl = rateLimit(`transactions-batch:${user.id}:${ip}`, { limit: 20, windowMs: 60_000 });
    if (!rl.success) {
      return json(
        { error: 'Terlalu banyak permintaan. Coba lagi dalam 1 menit.' },
        { status: 429 }
      );
    }

    const body = await event.request.json();
    const parsed = batchBodySchema.safeParse(body);

    if (!parsed.success) {
      return json(
        { error: 'Validasi gagal', details: parsed.error.flatten().fieldErrors },
        { status: 400 }
      );
    }

    const { transactions } = parsed.data;
    const nowIso = new Date().toISOString();

    const dataToInsert = transactions.map((t) => {
      const resolvedType = t.type ?? (t.amount < 0 ? 'income' : 'expense');
      return {
        user_id: user.id,
        client_id: t.client_id ?? null,
        type: resolvedType,
        amount: Math.abs(t.amount),
        category_id: resolvedType === 'transfer' ? null : (t.category_id ?? null),
        wallet_id: t.wallet_id,
        to_wallet_id: resolvedType === 'transfer' ? (t.to_wallet_id ?? null) : null,
        note: t.note ?? '',
        date: t.date,
        created_at: t.created_at ?? nowIso,
      };
    });

    const { data, error: dbError } = await event.locals.supabase
      .from('transactions')
      .upsert(dataToInsert, {
        onConflict: 'user_id,client_id',
        ignoreDuplicates: true,
      })
      .select('id');

    if (dbError) {
      console.error('[/api/transactions/batch] DB error:', dbError);
      return json({ error: 'Gagal menyimpan transaksi', message: dbError.message }, { status: 500 });
    }

    return json({ success: true, count: data?.length ?? 0 }, { status: 201 });
  } catch (err) {
    console.error('[/api/transactions/batch] Error:', err);
    return json({ error: 'Internal Server Error' }, { status: 500 });
  }
};
