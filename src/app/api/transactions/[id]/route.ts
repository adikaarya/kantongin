import { NextResponse } from 'next/server';
import { isAuthenticated } from '@/lib/auth';
import { getSupabaseAdmin } from '@/lib/supabase-admin';
import type { Transaction, TransactionType } from '@/types/finance';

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

    const supabase = getSupabaseAdmin();
    const { data: existingData, error: existingErr } = await supabase
      .from('transactions')
      .select('*')
      .eq('id', id)
      .maybeSingle();

    if (existingErr) {
      return NextResponse.json({ error: existingErr.message }, { status: 500 });
    }
    if (!existingData) {
      return NextResponse.json({ error: 'Transaksi tidak ditemukan.' }, { status: 404 });
    }

    const existing = existingData as Transaction;
    const updates: Record<string, unknown> = {};

    if ('status' in body) {
      if (body.status === 'approved' || body.status === 'discarded' || body.status === 'pending') {
        updates.status = body.status;
      } else {
        return NextResponse.json({ error: 'Status transaksi tidak valid.' }, { status: 400 });
      }
    }
    if ('title' in body) {
      if (typeof body.title !== 'string' || !body.title.trim()) {
        return NextResponse.json({ error: 'Judul transaksi wajib diisi.' }, { status: 400 });
      }
      updates.title = body.title.trim().slice(0, 120);
    }
    if ('amount' in body) {
      const val = Number(body.amount);
      if (!Number.isFinite(val) || val <= 0) {
        return NextResponse.json({ error: 'Nominal harus lebih dari 0.' }, { status: 400 });
      }
      updates.amount = Math.round(val);
    }
    if ('type' in body) {
      if (body.type === 'expense' || body.type === 'income' || body.type === 'transfer') {
        updates.type = body.type;
      } else {
        return NextResponse.json({ error: 'Tipe transaksi tidak valid.' }, { status: 400 });
      }
    }
    if ('wallet_id' in body) {
      if (typeof body.wallet_id !== 'string' || !body.wallet_id.trim()) {
        return NextResponse.json({ error: 'Pilih dompet sumber.' }, { status: 400 });
      }
      updates.wallet_id = body.wallet_id.trim();
    }
    if ('destination_wallet_id' in body) {
      updates.destination_wallet_id =
        typeof body.destination_wallet_id === 'string' && body.destination_wallet_id.trim()
          ? body.destination_wallet_id.trim()
          : null;
    }
    if ('category_id' in body) {
      updates.category_id =
        typeof body.category_id === 'string' && body.category_id.trim()
          ? body.category_id.trim()
          : null;
    }
    if ('transaction_date' in body) {
      if (
        typeof body.transaction_date !== 'string' ||
        !/^\d{4}-\d{2}-\d{2}$/.test(body.transaction_date)
      ) {
        return NextResponse.json(
          { error: 'Tanggal transaksi harus berformat YYYY-MM-DD.' },
          { status: 400 }
        );
      }
      updates.transaction_date = body.transaction_date;
    }

    // Enforce transfer check constraint cleanly whenever type, wallet_id, or destination_wallet_id is updated
    if ('type' in body || 'wallet_id' in body || 'destination_wallet_id' in body) {
      const nextType = (updates.type ?? existing.type) as TransactionType;
      const nextWalletId = String(updates.wallet_id ?? existing.wallet_id);
      const nextDestWalletId =
        'destination_wallet_id' in updates
          ? (updates.destination_wallet_id as string | null)
          : existing.destination_wallet_id;

      if (nextType === 'transfer') {
        if (!nextDestWalletId) {
          return NextResponse.json(
            { error: 'Dompet tujuan wajib dipilih untuk transaksi transfer.' },
            { status: 400 }
          );
        }
        if (nextDestWalletId === nextWalletId) {
          return NextResponse.json(
            { error: 'Dompet sumber dan tujuan tidak boleh sama.' },
            { status: 400 }
          );
        }
        updates.destination_wallet_id = nextDestWalletId;
      } else {
        updates.destination_wallet_id = null;
      }
    }

    if (Object.keys(updates).length === 0) {
      return NextResponse.json({ error: 'Tidak ada data yang diperbarui.' }, { status: 400 });
    }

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
