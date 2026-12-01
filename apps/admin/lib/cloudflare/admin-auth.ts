import { betterAuth } from 'better-auth';
import type { D1Database } from './d1-types';

export function createAdminAuth(input: {
  database: D1Database;
  baseURL: string;
  secret: string;
  legacyUserId?: string;
}) {
  const legacyUserId = input.legacyUserId;
  return betterAuth({
    database: input.database as never,
    baseURL: input.baseURL,
    secret: input.secret,
    trustedOrigins: [input.baseURL],
    emailAndPassword: {
      enabled: true,
      requireEmailVerification: false,
      autoSignIn: true,
    },
    advanced: {
      useSecureCookies: true,
      defaultCookieAttributes: { httpOnly: true, secure: true, sameSite: 'lax' },
      database: {
        generateId: (options) => options.model === 'user' && legacyUserId
          ? legacyUserId
          : crypto.randomUUID(),
      },
    },
    ...(legacyUserId ? {
      databaseHooks: {
        user: {
          create: {
            before: (user) => Promise.resolve({ data: { ...user, id: legacyUserId, emailVerified: true } }),
          },
        },
      },
    } : {}),
  });
}

export async function verifyLegacyPassword(input: {
  authURL: string;
  publishableKey: string;
  email: string;
  password: string;
}): Promise<{ id: string; email: string } | null> {
  try {
    const response = await fetch(`${input.authURL.replace(/\/$/, '')}/auth/v1/token?grant_type=password`, {
      method: 'POST',
      headers: { apikey: input.publishableKey, 'content-type': 'application/json' },
      body: JSON.stringify({ email: input.email, password: input.password }),
      redirect: 'error',
      signal: AbortSignal.timeout(10_000),
    });
    if (!response.ok) return null;
    const payload: unknown = await response.json();
    if (!isRecord(payload) || !isRecord(payload.user)
      || typeof payload.user.id !== 'string' || typeof payload.user.email !== 'string') return null;
    return { id: payload.user.id, email: payload.user.email.trim().toLowerCase() };
  } catch {
    return null;
  }
}

export async function toSafeAuthResponse(response: Response): Promise<Response> {
  const payload: unknown = await response.json().catch(() => null);
  const headers = new Headers({
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
  });
  for (const cookie of response.headers.getSetCookie()) headers.append('set-cookie', cookie);
  if (!response.ok) return Response.json({ error: '이메일 또는 비밀번호를 확인해 주세요.' }, { status: response.status, headers });
  return Response.json({ authenticated: isRecord(payload) && 'user' in payload }, { status: response.status, headers });
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}
