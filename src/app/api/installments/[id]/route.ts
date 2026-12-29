import { NextResponse } from 'next/server';
import { isAuthenticated } from '@/lib/auth';
import { advanceDateByOneMonth, getJakartaDateString } from '@/lib/format';
import { getSupabaseAdmin } from '@/lib/supabase-admin';
import type { Installment, Wallet } from '@/types/finance';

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

    // Special action: pay 1 month of an installment
    if (body.action === 'pay_month') {
      const { data: existing, error: fetchErr } = await supabase
        .from('installments')
        .select('*')
        .eq('id', id)
        .maybeSingle();

      if (fetchErr) {
        return NextResponse.json({ error: fetchErr.message }, { status: 500 });
      }
      if (!existing) {
        return NextResponse.json({ error: 'Cicilan tidak ditemukan.' }, { status: 404 });
      }

      const inst = existing as Installment;
      if (inst.status === 'paid_off' || inst.paid_months >= inst.total_months) {
        return NextResponse.json({ error: 'Cicilan ini sudah lunas.' }, { status: 400 });
      }

      const nextPaidMonths = Math.min(inst.total_months, Number(inst.paid_months) + 1);
      const nextStatus = nextPaidMonths >= inst.total_months ? 'paid_off' : 'active';
      const payUpdates: Record<string, unknown> = {
        paid_months: nextPaidMonths,
        status: nextStatus,
      };
      if ('next_due_date' in existing) {
        payUpdates.next_due_date =
          nextStatus === 'paid_off'
            ? null
            : advanceDateByOneMonth(inst.next_due_date, inst.due_day);
      }

      const { data: updated, error: updErr } = await supabase
        .from('installments')
        .update(payUpdates)
        .eq('id', id)
        .select('*')
        .single();

      if (updErr) {
        return NextResponse.json({ error: updErr.message }, { status: 500 });
      }

      let loggedTransfer = false;
      if (body.log_transfer === true) {
        const { data: walletRows } = await supabase.from('wallets').select('id, name, type');
        const wallets = (walletRows ?? []) as Array<Pick<Wallet, 'id' | 'name' | 'type'>>;
        const requestedId =
          typeof body.source_wallet_id === 'string' && body.source_wallet_id.trim()
            ? body.source_wallet_id.trim()
            : '';

        const sourceWallet =
          (requestedId ? wallets.find((w) => w.id === requestedId) : undefined) ??
          wallets.find((w) => w.name.toLowerCase() === 'bca') ??
          wallets.find((w) => w.type === 'bank');

        if (sourceWallet && sourceWallet.id !== inst.wallet_id) {
          const { error: txErr } = await supabase.from('transactions').insert({
            title: `Bayar Cicilan ${inst.name} (${nextPaidMonths}/${inst.total_months})`,
            amount: Math.round(Number(inst.monthly_amount)),
            type: 'transfer',
            wallet_id: sourceWallet.id,
            destination_wallet_id: inst.wallet_id,
            category_id: null,
            transaction_date: getJakartaDateString(),
            status: 'approved',
            source: 'web',
            raw_input: null,
            ai_note: `Pembayaran cicilan ke-${nextPaidMonths} dari ${inst.total_months}`,
          });

          if (!txErr) {
            loggedTransfer = true;
          }
        }
      }

      return NextResponse.json({ installment: updated, logged_transfer: loggedTransfer });
    }

    const updates: Record<string, unknown> = {};

    if (typeof body.name === 'string' && body.name.trim()) {
      updates.name = body.name.trim();
    }
    if (typeof body.wallet_id === 'string' && body.wallet_id.trim()) {
      updates.wallet_id = body.wallet_id.trim();
    }
    if ('total_amount' in body) {
      const val = Number(body.total_amount);
      if (!Number.isFinite(val) || val <= 0) {
        return NextResponse.json({ error: 'Total cicilan tidak valid.' }, { status: 400 });
      }
      updates.total_amount = Math.round(val);
    }
    if ('monthly_amount' in body) {
      const val = Number(body.monthly_amount);
      if (!Number.isFinite(val) || val <= 0) {
        return NextResponse.json({ error: 'Cicilan bulanan tidak valid.' }, { status: 400 });
      }
      updates.monthly_amount = Math.round(val);
    }
    if ('total_months' in body) {
      const val = Math.round(Number(body.total_months));
      if (!Number.isFinite(val) || val < 1) {
        return NextResponse.json({ error: 'Tenor minimal 1 bulan.' }, { status: 400 });
      }
      updates.total_months = val;
    }
    if ('paid_months' in body) {
      const val = Math.round(Number(body.paid_months));
      if (!Number.isFinite(val) || val < 0) {
        return NextResponse.json({ error: 'Jumlah bulan terbayar tidak valid.' }, { status: 400 });
      }
      updates.paid_months = val;
    }
    if ('due_day' in body) {
      const val = Math.round(Number(body.due_day));
      if (!Number.isFinite(val) || val < 1 || val > 31) {
        return NextResponse.json({ error: 'Tanggal jatuh tempo harus 1–31.' }, { status: 400 });
      }
      updates.due_day = val;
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
          { error: 'Tanggal jatuh tempo berikutnya harus berformat YYYY-MM-DD.' },
          { status: 400 }
        );
      }
    }
    if (body.status === 'active' || body.status === 'paid_off') {
      updates.status = body.status;
    }
    if ('notes' in body) {
      updates.notes =
        typeof body.notes === 'string' && body.notes.trim() ? body.notes.trim() : null;
    }

    if (Object.keys(updates).length === 0) {
      return NextResponse.json({ error: 'Tidak ada data yang diperbarui.' }, { status: 400 });
    }

    const { data, error } = await supabase
      .from('installments')
      .update(updates)
      .eq('id', id)
      .select('*')
      .single();

    if (error) {
      return NextResponse.json({ error: error.message }, { status: 500 });
    }

    return NextResponse.json({ installment: data });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Gagal memperbarui cicilan.';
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
    const { error } = await supabase.from('installments').delete().eq('id', id);

    if (error) {
      return NextResponse.json({ error: error.message }, { status: 500 });
    }

    return NextResponse.json({ ok: true });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Gagal menghapus cicilan.';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
