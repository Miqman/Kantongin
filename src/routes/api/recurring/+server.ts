import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { recurringRuleSchema } from '$lib/schemas/recurring';

export const GET: RequestHandler = async (event) => {
  try {
    const user = event.locals.user;
    if (!user) {
      return json({ error: 'Unauthorized' }, { status: 401 });
    }

    const { data: rules, error: dbError } = await event.locals.supabase
      .from('recurring_rules')
      .select('*, category:categories(*)')
      .eq('user_id', user.id)
      .order('is_active', { ascending: false })
      .order('next_date', { ascending: true });

    if (dbError) {
      console.error('[/api/recurring GET] DB Error:', dbError);
      return json({ error: 'Gagal mengambil transaksi berulang' }, { status: 500 });
    }

    return json(
      (rules ?? []).map((r) => ({
        ...r,
        amount: Number(r.amount) || 0,
        note: r.note ?? '',
      }))
    );
  } catch (err) {
    console.error('[/api/recurring GET] Server Error:', err);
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
    const parsed = recurringRuleSchema.safeParse(body);

    if (!parsed.success) {
      return json(
        { error: 'Validasi gagal', details: parsed.error.flatten().fieldErrors },
        { status: 400 }
      );
    }

    const { wallet_id, category_id, type, amount, note, day_of_month, next_date, is_active } =
      parsed.data;

    const { data: created, error: dbError } = await event.locals.supabase
      .from('recurring_rules')
      .insert({
        user_id: user.id,
        wallet_id,
        category_id,
        type,
        amount,
        note: note ?? '',
        day_of_month,
        next_date,
        is_active,
      })
      .select('*, category:categories(*)')
      .single();

    if (dbError || !created) {
      console.error('[/api/recurring POST] DB Error:', dbError);
      return json({ error: 'Gagal menambah transaksi berulang' }, { status: 500 });
    }

    return json(
      {
        ...created,
        amount: Number(created.amount) || 0,
        note: created.note ?? '',
      },
      { status: 201 }
    );
  } catch (err) {
    console.error('[/api/recurring POST] Server Error:', err);
    return json({ error: 'Internal Server Error' }, { status: 500 });
  }
};
