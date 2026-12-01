import { betterAuth } from 'better-auth';
import type { D1Database } from './d1-types';

export function createDealKeyAuth(input: {
  database: D1Database;
  baseURL: string;
  secret: string;
  legacyUserId?: string;
  markEmailVerified?: boolean;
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
    ...(legacyUserId || input.markEmailVerified ? {
      databaseHooks: {
        user: {
          create: {
            before: (user) => Promise.resolve({
              data: {
                ...user,
                ...(legacyUserId ? { id: legacyUserId } : {}),
                emailVerified: true,
              },
            }),
          },
        },
      },
    } : {}),
  });
}

export async function toSafeAuthResponse(
  response: Response,
  successMessage: string,
  errorMessage: string,
): Promise<Response> {
  const payload: unknown = await response.json().catch(() => null);
  const headers = new Headers({
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
  });
  for (const cookie of response.headers.getSetCookie()) headers.append('set-cookie', cookie);

  if (!response.ok) {
    return new Response(JSON.stringify({ error: errorMessage }), { status: response.status, headers });
  }

  const candidate = typeof payload === 'object' && payload !== null && 'user' in payload
    ? payload.user
    : null;
  const user = typeof candidate === 'object' && candidate !== null
    ? {
        id: 'id' in candidate && typeof candidate.id === 'string' ? candidate.id : undefined,
        email: 'email' in candidate && typeof candidate.email === 'string' ? candidate.email : undefined,
        name: 'name' in candidate && typeof candidate.name === 'string' ? candidate.name : undefined,
      }
    : null;

  return new Response(JSON.stringify({ message: successMessage, authenticated: Boolean(user?.id), user }), {
    status: response.status,
    headers,
  });
}

export async function verifyLegacyDealKeyPassword(input: {
  authURL: string;
  publishableKey: string;
  email: string;
  password: string;
}): Promise<{ id: string; email: string } | null> {
  let response: Response;
  try {
    response = await fetch(`${input.authURL.replace(/\/$/, '')}/auth/v1/token?grant_type=password`, {
      method: 'POST',
      headers: {
        apikey: input.publishableKey,
        'content-type': 'application/json',
      },
      body: JSON.stringify({ email: input.email, password: input.password }),
      redirect: 'error',
      signal: AbortSignal.timeout(10_000),
    });
  } catch {
    return null;
  }

  if (!response.ok) return null;
  try {
    const payload: unknown = await response.json();
    if (typeof payload !== 'object' || payload === null || !('user' in payload)) return null;
    const user = payload.user;
    if (typeof user !== 'object' || user === null || !('id' in user) || !('email' in user)) return null;
    if (typeof user.id !== 'string' || typeof user.email !== 'string') return null;
    return { id: user.id, email: user.email.trim().toLowerCase() };
  } catch {
    return null;
  }
}
