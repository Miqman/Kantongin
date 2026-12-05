import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { recurringRuleUpdateSchema } from '$lib/schemas/recurring';

export const PUT: RequestHandler = async (event) => {
  try {
    const user = event.locals.user;
    if (!user) {
      return json({ error: 'Unauthorized' }, { status: 401 });
    }

    const { id } = event.params;
    if (!id) {
      return json({ error: 'ID wajib diisi' }, { status: 400 });
    }

    const body = await event.request.json();
    const parsed = recurringRuleUpdateSchema.safeParse(body);

    if (!parsed.success) {
      return json(
        { error: 'Validasi gagal', details: parsed.error.flatten().fieldErrors },
        { status: 400 }
      );
    }

    const { data: updated, error: dbError } = await event.locals.supabase
      .from('recurring_rules')
      .update(parsed.data)
      .eq('id', id)
      .eq('user_id', user.id)
      .select('*, category:categories(*)')
      .single();

    if (dbError || !updated) {
      console.error('[/api/recurring/[id] PUT] DB Error:', dbError);
      return json({ error: 'Gagal memperbarui transaksi berulang' }, { status: 500 });
    }

    return json({
      ...updated,
      amount: Number(updated.amount) || 0,
      note: updated.note ?? '',
    });
  } catch (err) {
    console.error('[/api/recurring/[id] PUT] Server Error:', err);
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
      return json({ error: 'ID wajib diisi' }, { status: 400 });
    }

    const { error: dbError } = await event.locals.supabase
      .from('recurring_rules')
      .delete()
      .eq('id', id)
      .eq('user_id', user.id);

    if (dbError) {
      console.error('[/api/recurring/[id] DELETE] DB Error:', dbError);
      return json({ error: 'Gagal menghapus transaksi berulang' }, { status: 500 });
    }

    return json({ success: true });
  } catch (err) {
    console.error('[/api/recurring/[id] DELETE] Server Error:', err);
    return json({ error: 'Internal Server Error' }, { status: 500 });
  }
};
