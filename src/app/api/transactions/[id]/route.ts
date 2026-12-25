import { NextResponse } from 'next/server';
import { isAuthenticated } from '@/lib/auth';
import { getSupabaseAdmin } from '@/lib/supabase-admin';

export const dynamic = 'force-dynamic';

export async function PATCH(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  if (!(await isAuthenticated())) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  try {
    const { id } = await context.params;
    const body = (await request.json()) as Record<string, unknown>;
    const updates: Record<string, unknown> = {};

    if (body.status === 'approved' || body.status === 'discarded' || body.status === 'pending') {
      updates.status = body.status;
    }
    if (typeof body.title === 'string' && body.title.trim()) {
      updates.title = body.title.trim();
    }
    if ('amount' in body) {
      const val = Number(body.amount);
      if (!Number.isFinite(val) || val <= 0) {
        return NextResponse.json({ error: 'Nominal tidak valid.' }, { status: 400 });
      }
      updates.amount = Math.round(val);
    }
    if (typeof body.wallet_id === 'string' && body.wallet_id) {
      updates.wallet_id = body.wallet_id;
    }
    if ('destination_wallet_id' in body) {
      updates.destination_wallet_id =
        typeof body.destination_wallet_id === 'string' && body.destination_wallet_id
          ? body.destination_wallet_id
          : null;
    }
    if ('category_id' in body) {
      updates.category_id =
        typeof body.category_id === 'string' && body.category_id
          ? body.category_id
          : null;
    }
    if (typeof body.transaction_date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(body.transaction_date)) {
      updates.transaction_date = body.transaction_date;
    }

    if (Object.keys(updates).length === 0) {
      return NextResponse.json({ error: 'Tidak ada data yang diperbarui.' }, { status: 400 });
    }

    const supabase = getSupabaseAdmin();
    const { data, error } = await supabase
      .from('transactions')
      .update(updates)
      .eq('id', id)
      .select('*')
      .single();

    if (error) {
      return NextResponse.json({ error: error.message }, { status: 500 });
    }

    return NextResponse.json({ transaction: data });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Gagal memperbarui transaksi.';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

export async function DELETE(
  _request: Request,
  context: { params: Promise<{ id: string }> }
) {
  if (!(await isAuthenticated())) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  try {
    const { id } = await context.params;
    const supabase = getSupabaseAdmin();
    const { error } = await supabase.from('transactions').delete().eq('id', id);

    if (error) {
      return NextResponse.json({ error: error.message }, { status: 500 });
    }

    return NextResponse.json({ ok: true });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Gagal menghapus transaksi.';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
