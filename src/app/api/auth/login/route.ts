import { NextResponse } from 'next/server';
import { isPasscodeConfigured, setSessionCookie, verifyPasscode } from '@/lib/auth';

export const dynamic = 'force-dynamic';

export async function POST(request: Request) {
  if (!isPasscodeConfigured()) {
    return NextResponse.json(
      { error: 'APP_PASSCODE belum dikonfigurasi di server. Gunakan Demo Mode untuk mencoba aplikasi.' },
      { status: 503 }
    );
  }

  let body: { passcode?: string } = {};
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'Format request tidak valid.' }, { status: 400 });
  }

  const passcode = typeof body.passcode === 'string' ? body.passcode : '';
  if (!passcode.trim()) {
    return NextResponse.json({ error: 'Masukkan passcode terlebih dahulu.' }, { status: 400 });
  }

  if (!verifyPasscode(passcode)) {
    return NextResponse.json({ error: 'Passcode salah. Silakan coba lagi.' }, { status: 401 });
  }

  await setSessionCookie();
  return NextResponse.json({ authenticated: true });
}
