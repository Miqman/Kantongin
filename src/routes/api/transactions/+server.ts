import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { transactionSchema } from '$lib/schemas/transaction';
import { resolveTxType, txAbsAmount } from '$lib/wallet-helpers';

const PAGE_SIZE = 50;

export const GET: RequestHandler = async (event) => {
  try {
    const user = event.locals.user;
    if (!user) {
      return json({ error: 'Unauthorized' }, { status: 401 });
    }

    const searchParams = event.url.searchParams;
    const cursor = searchParams.get('cursor');       // ISO datetime of last item
    const startDate = searchParams.get('start_date'); // YYYY-MM-DD
    const endDate = searchParams.get('end_date');     // YYYY-MM-DD
    const limitParam = searchParams.get('limit');
    const typeParam = searchParams.get('type');       // 'income' | 'expense' | 'transfer'
    const categoryId = searchParams.get('category_id'); // UUID
    const walletId = searchParams.get('wallet_id');   // UUID
    const excludeTransfer = searchParams.get('exclude_transfer') === 'true';
    const search = searchParams.get('search');        // free-text search on note / category

    let limit = PAGE_SIZE;
    if (limitParam) {
      const parsedLimit = parseInt(limitParam, 10);
      if (!isNaN(parsedLimit) && parsedLimit > 0) {
        limit = parsedLimit;
      }
    }

    let query = event.locals.supabase
      .from('transactions')
      .select('*, category:categories(*)')
      .eq('user_id', user.id)
      .order('date', { ascending: false })
      .order('created_at', { ascending: false })
      .limit(limit);

    if (startDate) query = query.gte('date', startDate);
    if (endDate) query = query.lte('date', endDate);
    if (typeParam === 'income' || typeParam === 'expense' || typeParam === 'transfer') {
      query = query.eq('type', typeParam);
    } else if (excludeTransfer) {
      query = query.neq('type', 'transfer');
    }
    if (categoryId) query = query.eq('category_id', categoryId);

    // Gabungkan kondisi OR (wallet_id & search) secara aman agar tidak saling menimpa di PostgREST
    const orClauses: string[] = [];
    if (walletId) {
      orClauses.push(`wallet_id.eq.${walletId},to_wallet_id.eq.${walletId}`);
    }

    if (search) {
      const cleanSearch = search.replace(/[,()]/g, '').trim();
      if (cleanSearch) {
        const { data: matchedCats } = await event.locals.supabase
          .from('categories')
          .select('id')
          .ilike('name', `%${cleanSearch}%`);

        const catIds = (matchedCats ?? []).map((c: { id: string }) => c.id);
        if (catIds.length > 0) {
          orClauses.push(`note.ilike.%${cleanSearch}%,category_id.in.(${catIds.join(',')})`);
        } else {
          query = query.ilike('note', `%${cleanSearch}%`);
        }
      }
    }

    if (orClauses.length === 1) {
      query = query.or(orClauses[0]);
    } else if (orClauses.length > 1) {
      query = query.or(`and(${orClauses.map((c) => `or(${c})`).join(',')})`);
    }

    if (cursor) query = query.lt('created_at', cursor);

    const { data: transactions, error: dbError } = await query;

    if (dbError) {
      console.error('[/api/transactions GET] DB Error:', dbError);
      return json({ error: 'Gagal mengambil transaksi' }, { status: 500 });
    }

    const items = (transactions ?? []).map((tx) => ({
      ...tx,
      type: resolveTxType(tx),
      amount: txAbsAmount(tx),
    }));
    const nextCursor = items.length === limit ? items[items.length - 1].created_at : null;

    return json({
      data: items,
      nextCursor,
      hasMore: nextCursor !== null,
    });
  } catch (err) {
    console.error('[/api/transactions GET] Server Error:', err);
    return json({ error: 'Internal Server Error' }, { status: 500 });
  }
};

export const POST: RequestHandler = async (event) => {
  try {
    const user = event.locals.user;
    if (!user) {
      return json({ error: 'Unauthorized' }, { status: 401 });
    }

    const body = await event.request.json();
    const parsed = transactionSchema.safeParse(body);

    if (!parsed.success) {
      return json(
        { error: 'Validasi gagal', details: parsed.error.flatten().fieldErrors },
        { status: 400 }
      );
    }

    const { amount, category_id, wallet_id, to_wallet_id, note, date, client_id } = parsed.data;
    const resolvedType = parsed.data.type ?? (amount < 0 ? 'income' : 'expense');
    const normalizedAmount = Math.abs(amount);

    const { data: transaction, error: dbError } = await event.locals.supabase
      .from('transactions')
      .insert({
        user_id: user.id,
        client_id: client_id ?? null,
        type: resolvedType,
        amount: normalizedAmount,
        category_id: resolvedType === 'transfer' ? null : (category_id ?? null),
        wallet_id,
        to_wallet_id: resolvedType === 'transfer' ? (to_wallet_id ?? null) : null,
        note: note ?? '',
        date,
      })
      .select('*, category:categories(*)')
      .single();

    if (dbError) {
      console.error('[/api/transactions POST] DB Error:', dbError);
      return json({ error: 'Gagal menambah transaksi' }, { status: 500 });
    }

    return json(
      {
        ...transaction,
        type: resolveTxType(transaction),
        amount: txAbsAmount(transaction),
      },
      { status: 201 }
    );
  } catch (err) {
    console.error('[/api/transactions POST] Server Error:', err);
    return json({ error: 'Internal Server Error' }, { status: 500 });
  }
};
