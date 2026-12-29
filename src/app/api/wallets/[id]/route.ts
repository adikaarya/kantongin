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

    if (typeof body.name === 'string' && body.name.trim()) {
      updates.name = body.name.trim();
    }
    if ('purpose' in body) {
      updates.purpose =
        typeof body.purpose === 'string' && body.purpose.trim() ? body.purpose.trim() : null;
    }
    if ('initial_balance' in body) {
      const val = Number(body.initial_balance);
      if (!Number.isFinite(val)) {
        return NextResponse.json({ error: 'Saldo awal harus berupa angka.' }, { status: 400 });
      }
      updates.initial_balance = val;
    }
    if ('credit_limit' in body) {
      if (
        body.credit_limit === null ||
        body.credit_limit === undefined ||
        body.credit_limit === ''
      ) {
        updates.credit_limit = 0;
      } else {
        const val = Number(body.credit_limit);
        if (!Number.isFinite(val) || val < 0) {
          return NextResponse.json({ error: 'Limit kredit tidak valid.' }, { status: 400 });
        }
        updates.credit_limit = val;
      }
    }
    if ('billing_date' in body) {
      if (body.billing_date === null || body.billing_date === '') {
        updates.billing_date = null;
      } else {
        const val = Math.round(Number(body.billing_date));
        if (!Number.isFinite(val) || val < 1 || val > 31) {
          return NextResponse.json({ error: 'Tanggal tagihan harus antara 1–31.' }, { status: 400 });
        }
        updates.billing_date = val;
      }
    }
    if ('due_date' in body) {
      if (body.due_date === null || body.due_date === '') {
        updates.due_date = null;
      } else {
        const val = Math.round(Number(body.due_date));
        if (!Number.isFinite(val) || val < 1 || val > 31) {
          return NextResponse.json({ error: 'Tanggal jatuh tempo harus antara 1–31.' }, { status: 400 });
        }
        updates.due_date = val;
      }
    }
    if ('next_due_date' in body) {
      if (body.next_due_date === null || body.next_due_date === undefined || body.next_due_date === '') {
        updates.next_due_date = null;
      } else if (
        typeof body.next_due_date === 'string' &&
        /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/.test(body.next_due_date.trim())
      ) {
        updates.next_due_date = body.next_due_date.trim();
      } else {
        return NextResponse.json(
          { error: 'Tanggal pengingat berikutnya harus berformat YYYY-MM-DD.' },
          { status: 400 }
        );
      }
    }
    if ('icon' in body && typeof body.icon === 'string') {
      updates.icon = body.icon.trim() || null;
    }

    if (Object.keys(updates).length === 0) {
      return NextResponse.json({ error: 'Tidak ada data yang diperbarui.' }, { status: 400 });
    }

    const supabase = getSupabaseAdmin();
    const { data, error } = await supabase
      .from('wallets')
      .update(updates)
      .eq('id', id)
      .select('*')
      .single();

    if (error) {
      return NextResponse.json({ error: error.message }, { status: 500 });
    }

    return NextResponse.json({ wallet: data });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Gagal memperbarui dompet.';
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
    const { error } = await supabase.from('wallets').delete().eq('id', id);

    if (error) {
      return NextResponse.json({ error: error.message }, { status: 500 });
    }

    return NextResponse.json({ ok: true });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Gagal menghapus dompet.';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
