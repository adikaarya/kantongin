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

    if (typeof body.is_active === 'boolean') updates.is_active = body.is_active;
    if (typeof body.name === 'string' && body.name.trim()) updates.name = body.name.trim();
    if ('amount' in body) {
      const amount = Number(body.amount);
      if (!Number.isFinite(amount) || amount <= 0) {
        return NextResponse.json({ error: 'Nominal tidak valid.' }, { status: 400 });
      }
      updates.amount = amount;
    }
    if (body.billing_cycle === 'monthly' || body.billing_cycle === 'yearly') {
      updates.billing_cycle = body.billing_cycle;
    }
    if ('billing_day' in body) {
      const day = Math.round(Number(body.billing_day));
      if (!Number.isFinite(day) || day < 1 || day > 31) {
        return NextResponse.json({ error: 'Tanggal tagihan harus 1–31.' }, { status: 400 });
      }
      updates.billing_day = day;
    }
    if (typeof body.wallet_id === 'string' && body.wallet_id) {
      updates.wallet_id = body.wallet_id;
    }
    if ('category_id' in body) {
      updates.category_id =
        typeof body.category_id === 'string' && body.category_id.trim()
          ? body.category_id.trim()
          : null;
    }

    if (Object.keys(updates).length === 0) {
      return NextResponse.json({ error: 'Tidak ada data yang diperbarui.' }, { status: 400 });
    }

    const supabase = getSupabaseAdmin();
    const { data, error } = await supabase
      .from('recurring_subscriptions')
      .update(updates)
      .eq('id', id)
      .select('*')
      .single();

    if (error) {
      return NextResponse.json({ error: error.message }, { status: 500 });
    }

    return NextResponse.json({ subscription: data });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Gagal memperbarui langganan.';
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
    const { error } = await supabase.from('recurring_subscriptions').delete().eq('id', id);

    if (error) {
      return NextResponse.json({ error: error.message }, { status: 500 });
    }

    return NextResponse.json({ ok: true });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Gagal menghapus langganan.';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
