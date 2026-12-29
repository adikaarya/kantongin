import { NextResponse } from 'next/server';
import { isAuthenticated } from '@/lib/auth';
import { enrichInstallments } from '@/lib/dashboard-helpers';
import { getSupabaseAdmin } from '@/lib/supabase-admin';
import type { Installment, Wallet } from '@/types/finance';

export const dynamic = 'force-dynamic';

export async function GET() {
  if (!(await isAuthenticated())) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  try {
    const supabase = getSupabaseAdmin();
    const [installmentsRes, walletsRes] = await Promise.all([
      supabase
        .from('installments')
        .select('*')
        .order('status', { ascending: true })
        .order('due_day', { ascending: true }),
      supabase.from('wallets').select('*').order('name', { ascending: true }),
    ]);

    const firstError = installmentsRes.error || walletsRes.error;
    if (firstError) {
      return NextResponse.json({ error: firstError.message }, { status: 500 });
    }

    const installments = enrichInstallments(
      (installmentsRes.data ?? []) as Installment[],
      (walletsRes.data ?? []) as Wallet[]
    );

    return NextResponse.json({ installments });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Gagal memuat cicilan.';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

export async function POST(request: Request) {
  if (!(await isAuthenticated())) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  try {
    const body = (await request.json()) as Record<string, unknown>;
    const name = typeof body.name === 'string' ? body.name.trim() : '';
    const wallet_id = typeof body.wallet_id === 'string' ? body.wallet_id.trim() : '';
    const total_months = Math.round(Number(body.total_months));
    const due_day = Math.round(Number(body.due_day));
    const rawTotal =
      body.total_amount !== null && body.total_amount !== undefined && body.total_amount !== ''
        ? Number(body.total_amount)
        : NaN;
    const rawMonthly =
      body.monthly_amount !== null && body.monthly_amount !== undefined && body.monthly_amount !== ''
        ? Number(body.monthly_amount)
        : NaN;
    const rawPaid =
      body.paid_months !== null && body.paid_months !== undefined && body.paid_months !== ''
        ? Math.round(Number(body.paid_months))
        : 0;
    const notes =
      typeof body.notes === 'string' && body.notes.trim() ? body.notes.trim() : null;

    if (!name) {
      return NextResponse.json({ error: 'Nama cicilan wajib diisi.' }, { status: 400 });
    }
    if (!wallet_id) {
      return NextResponse.json({ error: 'Dompet/kartu cicilan wajib dipilih.' }, { status: 400 });
    }
    if (!Number.isFinite(total_months) || total_months < 1) {
      return NextResponse.json({ error: 'Tenor cicilan minimal 1 bulan.' }, { status: 400 });
    }
    if (!Number.isFinite(due_day) || due_day < 1 || due_day > 31) {
      return NextResponse.json({ error: 'Tanggal jatuh tempo harus antara 1–31.' }, { status: 400 });
    }

    let total_amount = Number.isFinite(rawTotal) && rawTotal > 0 ? Math.round(rawTotal) : 0;
    let monthly_amount = Number.isFinite(rawMonthly) && rawMonthly > 0 ? Math.round(rawMonthly) : 0;

    if (total_amount <= 0 && monthly_amount > 0) {
      total_amount = Math.round(monthly_amount * total_months);
    } else if (monthly_amount <= 0 && total_amount > 0) {
      monthly_amount = Math.round(total_amount / total_months);
    }

    if (total_amount <= 0 || monthly_amount <= 0) {
      return NextResponse.json(
        { error: 'Isi total cicilan atau cicilan per bulan yang valid (> 0).' },
        { status: 400 }
      );
    }

    const rawNextDue =
      typeof body.next_due_date === 'string' && body.next_due_date.trim()
        ? body.next_due_date.trim()
        : null;
    if (rawNextDue && !/^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/.test(rawNextDue)) {
      return NextResponse.json(
        { error: 'next_due_date harus berformat YYYY-MM-DD.' },
        { status: 400 }
      );
    }

    const paid_months = Number.isFinite(rawPaid)
      ? Math.min(total_months, Math.max(0, rawPaid))
      : 0;
    const status = paid_months >= total_months ? 'paid_off' : 'active';

    const insertPayload: Record<string, unknown> = {
      name,
      wallet_id,
      total_amount,
      monthly_amount,
      total_months,
      paid_months,
      due_day,
      status,
      notes,
    };
    if (rawNextDue) {
      insertPayload.next_due_date = rawNextDue;
    }

    const supabase = getSupabaseAdmin();
    const { data, error } = await supabase
      .from('installments')
      .insert(insertPayload)
      .select('*')
      .single();

    if (error) {
      return NextResponse.json({ error: error.message }, { status: 500 });
    }

    return NextResponse.json({ installment: data }, { status: 201 });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Gagal menambah cicilan.';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
