import { NextResponse } from 'next/server';
import { hasSupabaseEnv } from '@closed-commerce/db';
import { createServerAppClient } from '@/lib/supabase-server';
import { createDealKeyAuth, toSafeAuthResponse, verifyLegacyDealKeyPassword } from '@/lib/cloudflare/dealkey-auth';
import { getAuthRuntimeBindings } from '@/lib/cloudflare/runtime-bindings';

type LoginBody = { email?: unknown; password?: unknown };

function invalidCredentials() {
  return NextResponse.json({ error: '이메일 또는 비밀번호를 확인해 주세요.' }, { status: 401 });
}

export async function POST(request: Request) {
  if (process.env.DEALKEY_PUBLIC_CATALOG !== '1') {
    const body = await request.json() as { email?: string; password?: string };
    if (!body.email || !body.password) return NextResponse.json({ error: '이메일과 비밀번호를 입력해 주세요.' }, { status: 400 });
    if (!hasSupabaseEnv()) return NextResponse.json({ message: '데모 로그인되었습니다. 상품과 주문 흐름을 확인할 수 있습니다.' });
    const supabase = await createServerAppClient();
    const { error } = await supabase.auth.signInWithPassword({ email: body.email, password: body.password });
    if (error) return invalidCredentials();
    return NextResponse.json({ message: '로그인되었습니다.' });
  }

  let body: LoginBody;
  try {
    body = await request.json() as LoginBody;
  } catch {
    return NextResponse.json({ error: '로그인 정보를 확인해 주세요.' }, { status: 400 });
  }
  if (typeof body.email !== 'string' || typeof body.password !== 'string'
    || body.email.length > 320 || body.password.length < 8 || body.password.length > 128) {
    return NextResponse.json({ error: '로그인 정보를 확인해 주세요.' }, { status: 400 });
  }

  const email = body.email.trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return invalidCredentials();
  const bindings = getAuthRuntimeBindings();
  if (!bindings.authSecret) {
    return NextResponse.json({ error: '로그인 시스템 설정이 완료되지 않았습니다.' }, { status: 503 });
  }

  try {
    const ipAddress = request.headers.get('cf-connecting-ip');
    if (!ipAddress) return NextResponse.json({ error: '로그인 요청을 확인할 수 없습니다.' }, { status: 503 });
    const rate = await bindings.loginRateLimiter.limit({ key: ipAddress });
    if (!rate.success) return NextResponse.json({ error: '로그인 시도가 너무 많습니다. 잠시 후 다시 시도해 주세요.' }, { status: 429 });

    const localUser = await bindings.database.prepare('SELECT id FROM "user" WHERE lower(email) = ? LIMIT 1')
      .bind(email).first<{ id: string }>();
    const auth = createDealKeyAuth({
      database: bindings.database,
      baseURL: bindings.baseURL,
      secret: bindings.authSecret,
    });

    if (localUser) {
      const result = await auth.api.signInEmail({
        body: { email, password: body.password },
        headers: request.headers,
        asResponse: true,
      });
      return toSafeAuthResponse(result, '로그인되었습니다.', '이메일 또는 비밀번호를 확인해 주세요.');
    }

    if (!bindings.supabaseAuthURL || !bindings.supabasePublishableKey) return invalidCredentials();
    const legacy = await verifyLegacyDealKeyPassword({
      authURL: bindings.supabaseAuthURL,
      publishableKey: bindings.supabasePublishableKey,
      email,
      password: body.password,
    });
    if (!legacy || legacy.email !== email) return invalidCredentials();

    const sourceIdentity = await bindings.database.prepare(`
      SELECT id FROM legacy_auth_users
      WHERE id = ? AND lower(email) = ? AND email_confirmed_at IS NOT NULL
        AND migrated_at IS NULL
      LIMIT 1
    `).bind(legacy.id, email).first<{ id: string }>();
    if (!sourceIdentity) return invalidCredentials();

    const migrationAuth = createDealKeyAuth({
      database: bindings.database,
      baseURL: bindings.baseURL,
      secret: bindings.authSecret,
      legacyUserId: sourceIdentity.id,
    });
    let result = await migrationAuth.api.signUpEmail({
      body: { email, password: body.password, name: email },
      headers: request.headers,
      asResponse: true,
    });

    // A simultaneous first login may have created the local account. Retry only
    // against that local credential after the legacy password was verified.
    if (!result.ok) {
      const racedUser = await bindings.database.prepare('SELECT id FROM "user" WHERE id = ? AND lower(email) = ? LIMIT 1')
        .bind(sourceIdentity.id, email).first<{ id: string }>();
      if (!racedUser) return NextResponse.json({ error: '로그인 계정을 준비하지 못했습니다.' }, { status: 503 });
      result = await migrationAuth.api.signInEmail({
        body: { email, password: body.password },
        headers: request.headers,
        asResponse: true,
      });
    }
    if (!result.ok) return NextResponse.json({ error: '로그인 계정을 준비하지 못했습니다.' }, { status: 503 });

    await bindings.database.prepare('UPDATE legacy_auth_users SET migrated_at = ? WHERE id = ? AND migrated_at IS NULL')
      .bind(new Date().toISOString(), sourceIdentity.id).run();
    return toSafeAuthResponse(result, '로그인되었습니다.', '로그인 계정을 준비하지 못했습니다.');
  } catch {
    return NextResponse.json({ error: '로그인할 수 없습니다. 잠시 후 다시 시도해 주세요.' }, { status: 503 });
  }
}
