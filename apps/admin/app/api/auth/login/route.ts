import { NextResponse } from 'next/server';
import { canAccessAdmin, getProfileRole } from '@closed-commerce/auth';
import { hasSupabaseEnv } from '@closed-commerce/db';
import { createServerAppClient } from '@/lib/supabase-server';
import {
  createAdminAuth,
  toSafeAuthResponse,
  verifyLegacyPassword,
} from '@/lib/cloudflare/admin-auth';
import { getAdminAuthBindings } from '@/lib/cloudflare/runtime-bindings';

function jsonError(message: string, status: number) {
  return NextResponse.json(
    { error: message },
    { status, headers: { 'Cache-Control': 'no-store' } },
  );
}

async function cloudflareLogin(request: Request) {
  let stage = 'parse';
  try {
    let body: { loginId?: unknown; email?: unknown; password?: unknown };
    try {
      body = (await request.json()) as typeof body;
    } catch {
      return jsonError('로그인 정보를 확인해 주세요.', 400);
    }
    const rawLogin =
      typeof body.loginId === 'string'
        ? body.loginId
        : typeof body.email === 'string'
          ? body.email
          : '';
    const password = body.password;
    if (
      !rawLogin ||
      typeof password !== 'string' ||
      password.length < 8 ||
      password.length > 128
    ) {
      return jsonError('이메일 또는 비밀번호를 확인해 주세요.', 401);
    }
    const email = (
      rawLogin.includes('@')
        ? rawLogin
        : `${rawLogin}@${process.env.ADMIN_LOGIN_EMAIL_DOMAIN ?? 'dealkey.co.kr'}`
    )
      .trim()
      .toLowerCase();
    if (email.length > 320 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))
      return jsonError('이메일 또는 비밀번호를 확인해 주세요.', 401);

    stage = 'bindings';
    const bindings = getAdminAuthBindings();
    stage = 'origin';
    const origin = request.headers.get('origin');
    if (!origin || new URL(origin).origin !== new URL(bindings.baseURL).origin)
      return jsonError('요청 출처를 확인해 주세요.', 403);
    const ipAddress = request.headers.get('cf-connecting-ip');
    if (!ipAddress) return jsonError('로그인 요청을 확인할 수 없습니다.', 503);
    stage = 'rate_limit';
    const rate = await bindings.loginRateLimiter.limit({ key: ipAddress });
    if (!rate.success)
      return jsonError(
        '로그인 시도가 너무 많습니다. 잠시 후 다시 시도해 주세요.',
        429,
      );

    stage = 'local_user_lookup';
    const existing = await bindings.authDatabase
      .prepare('SELECT id FROM "user" WHERE lower(email) = ? LIMIT 1')
      .bind(email)
      .first<{ id: string }>();
    const baseAuth = createAdminAuth({
      database: bindings.authDatabase,
      baseURL: bindings.baseURL,
      secret: bindings.authSecret,
    });

    if (existing) {
      stage = 'existing_user_role_lookup';
      const role = await bindings.commerceDatabase
        .prepare('SELECT role FROM profiles WHERE id = ? LIMIT 1')
        .bind(existing.id)
        .first<{ role: string | null }>();
      if (role?.role !== 'admin' && role?.role !== 'operator')
        return jsonError('이메일 또는 비밀번호를 확인해 주세요.', 401);
      stage = 'existing_user_sign_in';
      const result = await baseAuth.api.signInEmail({
        body: { email, password },
        headers: request.headers,
        asResponse: true,
      });
      return toSafeAuthResponse(result);
    }

    stage = 'legacy_user_lookup';
    const source = await bindings.authDatabase
      .prepare(
        `
    SELECT id FROM legacy_auth_users
    WHERE lower(email) = ? AND email_confirmed_at IS NOT NULL AND migrated_at IS NULL
    LIMIT 1
  `,
      )
      .bind(email)
      .first<{ id: string }>();
    if (!source) return jsonError('이메일 또는 비밀번호를 확인해 주세요.', 401);
    stage = 'legacy_role_lookup';
    const role = await bindings.commerceDatabase
      .prepare('SELECT role FROM profiles WHERE id = ? LIMIT 1')
      .bind(source.id)
      .first<{ role: string | null }>();
    if (role?.role !== 'admin' && role?.role !== 'operator')
      return jsonError('이메일 또는 비밀번호를 확인해 주세요.', 401);

    stage = 'legacy_password_verify';
    const legacy = await verifyLegacyPassword({
      authURL: bindings.supabaseAuthURL,
      publishableKey: bindings.supabasePublishableKey,
      email,
      password,
    });
    if (!legacy || legacy.id !== source.id || legacy.email !== email)
      return jsonError('이메일 또는 비밀번호를 확인해 주세요.', 401);

    const migrationAuth = createAdminAuth({
      database: bindings.authDatabase,
      baseURL: bindings.baseURL,
      secret: bindings.authSecret,
      legacyUserId: source.id,
    });
    stage = 'legacy_account_create';
    let result = await migrationAuth.api.signUpEmail({
      body: { email, password, name: email },
      headers: request.headers,
      asResponse: true,
    });
    if (!result.ok) {
      stage = 'legacy_account_race_lookup';
      const racedUser = await bindings.authDatabase
        .prepare(
          'SELECT id FROM "user" WHERE id = ? AND lower(email) = ? LIMIT 1',
        )
        .bind(source.id, email)
        .first<{ id: string }>();
      if (!racedUser)
        return jsonError('로그인 계정을 준비하지 못했습니다.', 503);
      stage = 'legacy_account_race_sign_in';
      result = await migrationAuth.api.signInEmail({
        body: { email, password },
        headers: request.headers,
        asResponse: true,
      });
    }
    if (!result.ok) return jsonError('로그인 계정을 준비하지 못했습니다.', 503);
    stage = 'legacy_migration_mark';
    await bindings.authDatabase
      .prepare(
        'UPDATE legacy_auth_users SET migrated_at = ? WHERE id = ? AND migrated_at IS NULL',
      )
      .bind(new Date().toISOString(), source.id)
      .run();
    return toSafeAuthResponse(result);
  } catch (error) {
    console.error(
      'Cloudflare admin login failed',
      JSON.stringify({
        stage,
        errorName: error instanceof Error ? error.name : 'unknown',
      }),
    );
    return jsonError('로그인할 수 없습니다. 잠시 후 다시 시도해 주세요.', 503);
  }
}

export async function POST(request: Request) {
  if (process.env.DEALKEY_ADMIN_CLOUDFLARE === '1') {
    return cloudflareLogin(request);
  }
  if (!hasSupabaseEnv())
    return NextResponse.json({ message: '데모 관리자 로그인입니다.' });
  const body = (await request.json()) as {
    loginId?: string;
    email?: string;
    password?: string;
  };
  const loginId = body.loginId?.trim() || body.email?.trim();
  if (!loginId || !body.password)
    return NextResponse.json(
      { error: '아이디와 비밀번호를 입력해 주세요.' },
      { status: 400 },
    );
  const email = loginId.includes('@')
    ? loginId
    : `${loginId}@${process.env.ADMIN_LOGIN_EMAIL_DOMAIN ?? 'dealkey.co.kr'}`;
  const client = await createServerAppClient();
  const { data, error } = await client.auth.signInWithPassword({
    email,
    password: body.password,
  });
  if (error || !data.user)
    return NextResponse.json(
      { error: '이메일 또는 비밀번호를 확인해 주세요.' },
      { status: 401 },
    );
  const role = await getProfileRole(client, data.user.id);
  if (!canAccessAdmin(role)) {
    await client.auth.signOut();
    return NextResponse.json(
      { error: '관리자 권한이 없습니다.' },
      { status: 403 },
    );
  }
  return NextResponse.json({ message: '관리자 로그인되었습니다.' });
}
