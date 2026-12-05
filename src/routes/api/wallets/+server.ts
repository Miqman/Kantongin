import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { walletSchema } from '$lib/schemas/wallet';

export const GET: RequestHandler = async (event) => {
  try {
    const user = event.locals.user;
    if (!user) {
      return json({ error: 'Unauthorized' }, { status: 401 });
    }

    const { data: wallets, error: dbError } = await event.locals.supabase
      .from('wallet_balances')
      .select('*')
      .eq('user_id', user.id)
      .order('is_archived', { ascending: true })
      .order('created_at', { ascending: true });

    if (dbError) {
      console.error('[/api/wallets GET] DB Error:', dbError);
      return json({ error: 'Gagal mengambil dompet' }, { status: 500 });
    }

    // Lazy-create 'Dompet Utama' untuk pengguna baru (termasuk Google OAuth)
    if (!wallets || wallets.length === 0) {
      const { data: created, error: createErr } = await event.locals.supabase
        .from('wallets')
        .insert({
          user_id: user.id,
          name: 'Dompet Utama',
          kind: 'cash',
          initial_balance: 0,
          is_archived: false,
        })
        .select('*')
        .single();

      if (createErr || !created) {
        console.error('[/api/wallets GET] Lazy-create Error:', createErr);
        return json({ error: 'Gagal membuat dompet default' }, { status: 500 });
      }

      return json([
        {
          ...created,
          initial_balance: Number(created.initial_balance) || 0,
          balance: Number(created.initial_balance) || 0,
        },
      ]);
    }

    return json(
      wallets.map((w) => ({
        ...w,
        initial_balance: Number(w.initial_balance) || 0,
        balance: Number(w.balance) || 0,
      }))
    );
  } catch (err) {
    console.error('[/api/wallets GET] Server Error:', err);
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
    const parsed = walletSchema.safeParse(body);

    if (!parsed.success) {
      return json(
        { error: 'Validasi gagal', details: parsed.error.flatten().fieldErrors },
        { status: 400 }
      );
    }

    const { name, kind, initial_balance, is_archived } = parsed.data;

    const { data: wallet, error: dbError } = await event.locals.supabase
      .from('wallets')
      .insert({
        user_id: user.id,
        name,
        kind,
        initial_balance,
        is_archived,
      })
      .select('*')
      .single();

    if (dbError || !wallet) {
      console.error('[/api/wallets POST] DB Error:', dbError);
      return json({ error: 'Gagal menambah dompet' }, { status: 500 });
    }

    return json(
      {
        ...wallet,
        initial_balance: Number(wallet.initial_balance) || 0,
        balance: Number(wallet.initial_balance) || 0,
      },
      { status: 201 }
    );
  } catch (err) {
    console.error('[/api/wallets POST] Server Error:', err);
    return json({ error: 'Internal Server Error' }, { status: 500 });
  }
};
