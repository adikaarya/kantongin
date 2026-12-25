import 'server-only';
import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import { cookies } from 'next/headers';

export const SESSION_COOKIE_NAME = 'kantongin_session';
const SESSION_PAYLOAD = 'kantongin:session:v1';

function sha256(value: string): Buffer {
  return createHash('sha256').update(value, 'utf8').digest();
}

export function safeEqual(a: string, b: string): boolean {
  const hashA = sha256(a);
  const hashB = sha256(b);
  return timingSafeEqual(hashA, hashB);
}

export function createSessionToken(passcode: string): string {
  return createHmac('sha256', passcode).update(SESSION_PAYLOAD, 'utf8').digest('hex');
}

export function isPasscodeConfigured(): boolean {
  return Boolean(process.env.APP_PASSCODE && process.env.APP_PASSCODE.trim().length > 0);
}

export function verifyPasscode(input: string): boolean {
  const expected = process.env.APP_PASSCODE;
  if (!expected || expected.trim().length === 0) return false;
  return safeEqual(input.trim(), expected.trim());
}

export async function isAuthenticated(): Promise<boolean> {
  const expected = process.env.APP_PASSCODE;
  if (!expected || expected.trim().length === 0) return false;
  const cookieStore = await cookies();
  const token = cookieStore.get(SESSION_COOKIE_NAME)?.value;
  if (!token) return false;
  const validToken = createSessionToken(expected.trim());
  return safeEqual(token, validToken);
}

export async function setSessionCookie(): Promise<void> {
  const expected = process.env.APP_PASSCODE;
  if (!expected || expected.trim().length === 0) {
    throw new Error('APP_PASSCODE belum dikonfigurasi di environment.');
  }
  const token = createSessionToken(expected.trim());
  const cookieStore = await cookies();
  cookieStore.set(SESSION_COOKIE_NAME, token, {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    path: '/',
    maxAge: 60 * 60 * 24 * 30,
  });
}

export async function clearSessionCookie(): Promise<void> {
  const cookieStore = await cookies();
  cookieStore.set(SESSION_COOKIE_NAME, '', {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    path: '/',
    maxAge: 0,
  });
}
