import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { walletUpdateSchema } from '$lib/schemas/wallet';

export const PUT: RequestHandler = async (event) => {
  try {
    const user = event.locals.user;
    if (!user) {
      return json({ error: 'Unauthorized' }, { status: 401 });
    }

    const { id } = event.params;
    if (!id) {
      return json({ error: 'ID dompet wajib diisi' }, { status: 400 });
    }

    const body = await event.request.json();
    const parsed = walletUpdateSchema.safeParse(body);

    if (!parsed.success) {
      return json(
        { error: 'Validasi gagal', details: parsed.error.flatten().fieldErrors },
        { status: 400 }
      );
    }

    // Jika akan mengarsipkan, pastikan masih ada minimal 1 dompet aktif lainnya
    if (parsed.data.is_archived === true) {
      const { count } = await event.locals.supabase
        .from('wallets')
        .select('id', { count: 'exact', head: true })
        .eq('user_id', user.id)
        .eq('is_archived', false)
        .neq('id', id);

      if ((count ?? 0) === 0) {
        return json({ error: 'Minimal harus ada satu dompet aktif' }, { status: 400 });
      }
    }

    const { data: wallet, error: dbError } = await event.locals.supabase
      .from('wallets')
      .update(parsed.data)
      .eq('id', id)
      .eq('user_id', user.id)
      .select('*')
      .single();

    if (dbError || !wallet) {
      console.error('[/api/wallets/[id] PUT] DB Error:', dbError);
      return json({ error: 'Gagal memperbarui dompet' }, { status: 500 });
    }

    return json({
      ...wallet,
      initial_balance: Number(wallet.initial_balance) || 0,
    });
  } catch (err) {
    console.error('[/api/wallets/[id] PUT] Server Error:', err);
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
      return json({ error: 'ID dompet wajib diisi' }, { status: 400 });
    }

    // Pastikan masih ada minimal 1 dompet aktif lainnya
    const { count: otherActiveCount } = await event.locals.supabase
      .from('wallets')
      .select('id', { count: 'exact', head: true })
      .eq('user_id', user.id)
      .eq('is_archived', false)
      .neq('id', id);

    if ((otherActiveCount ?? 0) === 0) {
      return json({ error: 'Minimal harus ada satu dompet aktif' }, { status: 400 });
    }

    // Jika dompet sudah memiliki transaksi, arsipkan agar riwayat tidak rusak
    const { count: txCount } = await event.locals.supabase
      .from('transactions')
      .select('id', { count: 'exact', head: true })
      .eq('user_id', user.id)
      .or(`wallet_id.eq.${id},to_wallet_id.eq.${id}`);

    if ((txCount ?? 0) > 0) {
      const { data: archived, error: archErr } = await event.locals.supabase
        .from('wallets')
        .update({ is_archived: true })
        .eq('id', id)
        .eq('user_id', user.id)
        .select('*')
        .single();

      if (archErr) {
        console.error('[/api/wallets/[id] DELETE archive] DB Error:', archErr);
        return json({ error: 'Gagal mengarsipkan dompet' }, { status: 500 });
      }

      return json({ archived: true, wallet: archived });
    }

    const { error: delErr } = await event.locals.supabase
      .from('wallets')
      .delete()
      .eq('id', id)
      .eq('user_id', user.id);

    if (delErr) {
      console.error('[/api/wallets/[id] DELETE] DB Error:', delErr);
      return json({ error: 'Gagal menghapus dompet' }, { status: 500 });
    }

    return json({ deleted: true });
  } catch (err) {
    console.error('[/api/wallets/[id] DELETE] Server Error:', err);
    return json({ error: 'Internal Server Error' }, { status: 500 });
  }
};
