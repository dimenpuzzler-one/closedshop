import { NextResponse } from 'next/server';
import { DEMO_REFERRAL_CODES } from '@closed-commerce/commerce';
import { createServiceRoleSupabaseClient, hasServiceRoleEnv, resolveRuntimeMode } from '@closed-commerce/db';
import { logServerError, logServerEvent, newRequestId } from '@closed-commerce/observability';
import { referralCodeSchema, signupSchema } from '@closed-commerce/validation';
import { createServerAppClient } from '@/lib/supabase-server';
import { createDealKeyAuth, toSafeAuthResponse } from '@/lib/cloudflare/dealkey-auth';
import { getSignupRuntimeBindings } from '@/lib/cloudflare/runtime-bindings';

type ReferralRow = {
  id: string;
  owner_user_id: string;
  campaign_id: string | null;
  starts_at: string | null;
  expires_at: string | null;
};

function optionalCampaignField(value: unknown): string | null {
  return typeof value === 'string' ? value.trim().slice(0, 200) || null : null;
}

function referralIsCurrent(referral: ReferralRow, now: number): boolean {
  const startsAt = referral.starts_at ? Date.parse(referral.starts_at) : null;
  const expiresAt = referral.expires_at ? Date.parse(referral.expires_at) : null;
  return (startsAt === null || (Number.isFinite(startsAt) && startsAt <= now))
    && (expiresAt === null || (Number.isFinite(expiresAt) && expiresAt >= now));
}

async function signupOnCloudflare(request: Request) {
  const contentLength = Number(request.headers.get('content-length') ?? 0);
  if (contentLength > 8_192) return NextResponse.json({ error: '가입 정보를 확인해 주세요.' }, { status: 413 });

  let body: Record<string, unknown>;
  try {
    const raw = await request.text();
    if (raw.length > 8_192) return NextResponse.json({ error: '가입 정보를 확인해 주세요.' }, { status: 413 });
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) throw new Error('invalid body');
    body = parsed as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: '가입 정보를 확인해 주세요.' }, { status: 400 });
  }

  const parsedSignup = signupSchema.safeParse({
    email: body.email ?? '',
    password: body.password ?? '',
    confirmPassword: body.confirmPassword ?? '',
    displayName: body.displayName ?? '',
  });
  const parsedCode = referralCodeSchema.safeParse({ code: body.referralCode ?? '' });
  if (!parsedSignup.success || !parsedCode.success) {
    const error = !parsedSignup.success
      ? parsedSignup.error.issues[0]?.message ?? '이름, 이메일, 비밀번호를 확인해 주세요.'
      : '유효한 Referral Code를 입력해 주세요.';
    return NextResponse.json({ error }, { status: 400 });
  }
  if (parsedSignup.data.password.length > 128) {
    return NextResponse.json({ error: '비밀번호는 128자 이하여야 합니다.' }, { status: 400 });
  }

  const bindings = getSignupRuntimeBindings();
  if (!bindings.authSecret) return NextResponse.json({ error: '가입 시스템 설정이 완료되지 않았습니다.' }, { status: 503 });
  const ipAddress = request.headers.get('cf-connecting-ip');
  if (!ipAddress) return NextResponse.json({ error: '가입 요청을 확인할 수 없습니다.' }, { status: 503 });
  const rate = await bindings.signupRateLimiter.limit({ key: ipAddress });
  if (!rate.success) return NextResponse.json({ error: '가입 시도가 너무 많습니다. 잠시 후 다시 시도해 주세요.' }, { status: 429 });

  const { email, password, displayName } = parsedSignup.data;
  const normalizedEmail = email.toLowerCase();
  const normalizedCode = parsedCode.data.code.toUpperCase();
  try {
    // Keep existing Supabase identities from being recreated as new accounts.
    const [legacyIdentity, localIdentity] = await Promise.all([
      bindings.commerceDatabase.prepare('SELECT id FROM auth_users WHERE lower(email) = ? LIMIT 1')
        .bind(normalizedEmail).first<{ id: string }>(),
      bindings.authDatabase.prepare('SELECT id FROM "user" WHERE lower(email) = ? LIMIT 1')
        .bind(normalizedEmail).first<{ id: string }>(),
    ]);
    if (legacyIdentity || localIdentity) {
      return NextResponse.json({ error: '이미 사용 중인 이메일이거나 가입 정보를 확인할 수 없습니다.' }, { status: 409 });
    }

    const referral = await bindings.commerceDatabase.prepare(`
      SELECT r.id, r.owner_user_id, r.campaign_id, r.starts_at, r.expires_at
      FROM referral_codes r
      JOIN profiles p ON p.id = r.owner_user_id
      WHERE r.code = ? AND r.status = 'active'
      LIMIT 1
    `).bind(normalizedCode).first<ReferralRow>();
    if (!referral || !referral.owner_user_id || !referralIsCurrent(referral, Date.now())) {
      return NextResponse.json({ error: '현재 사용할 수 없는 Referral Code입니다.' }, { status: 400 });
    }

    const auth = createDealKeyAuth({
      database: bindings.authDatabase,
      baseURL: bindings.baseURL,
      secret: bindings.authSecret,
      markEmailVerified: true,
    });
    const created = await auth.api.signUpEmail({
      body: { email: normalizedEmail, password, name: displayName },
      headers: request.headers,
      asResponse: true,
    });
    if (!created.ok) return NextResponse.json({ error: '회원가입을 완료하지 못했습니다. 입력 정보를 확인해 주세요.' }, { status: 409 });

    const payload: unknown = await created.clone().json().catch(() => null);
    const candidateUser = typeof payload === 'object' && payload !== null && 'user' in payload ? payload.user : null;
    const userId = typeof candidateUser === 'object' && candidateUser !== null
      && 'id' in candidateUser && typeof candidateUser.id === 'string'
      ? candidateUser.id
      : null;
    if (!userId) return NextResponse.json({ error: '가입 계정을 확인하지 못했습니다.' }, { status: 503 });

    const now = new Date().toISOString();
    try {
      const writes = await bindings.commerceDatabase.batch([
        bindings.commerceDatabase.prepare(`
          INSERT INTO auth_users (id, email, email_confirmed_at, created_at, updated_at, last_sign_in_at)
          VALUES (?, ?, ?, ?, ?, ?)
        `).bind(userId, normalizedEmail, now, now, now, now),
        bindings.commerceDatabase.prepare(`
          INSERT INTO profiles (id, display_name, role, created_at, updated_at)
          VALUES (?, ?, 'customer', ?, ?)
        `).bind(userId, displayName, now, now),
        bindings.commerceDatabase.prepare(`
          INSERT INTO referral_relationships
            (id, referred_user_id, referrer_user_id, referral_code_id, source, campaign_id, created_at)
          VALUES (?, ?, ?, ?, 'link', ?, ?)
        `).bind(crypto.randomUUID(), userId, referral.owner_user_id, referral.id, referral.campaign_id, now),
      ]);
      if (writes.some((result) => !result.success)) throw new Error('signup relation batch failed');
    } catch {
      // Better Auth commits before the commerce batch. Roll back the auth user
      // (and its cascaded account/session) if profile or referral creation fails.
      await bindings.authDatabase.prepare('DELETE FROM "user" WHERE id = ?').bind(userId).run().catch(() => null);
      return NextResponse.json({ error: '회원 프로필 또는 Referral 귀속을 저장하지 못했습니다. 다시 시도해 주세요.' }, { status: 503 });
    }

    const analyticsEvent = bindings.commerceDatabase.prepare(`
      INSERT INTO analytics_events
        (id, user_id, event_name, referral_code, referrer_user_id, campaign_id,
         utm_source, utm_medium, utm_campaign, properties, occurred_at)
      VALUES (?, ?, 'signup', ?, ?, ?, ?, ?, ?, ?, ?)
    `).bind(
      crypto.randomUUID(), userId, normalizedCode, referral.owner_user_id, referral.campaign_id,
      optionalCampaignField(body.utmSource), optionalCampaignField(body.utmMedium),
      optionalCampaignField(body.utmCampaign), JSON.stringify({ source: 'web' }), now,
    );
    await bindings.commerceDatabase.batch([analyticsEvent]).catch(() => []);
    return toSafeAuthResponse(created, '회원가입과 로그인이 완료되었습니다.', '회원가입을 완료하지 못했습니다.');
  } catch {
    return NextResponse.json({ error: '가입 시스템을 사용할 수 없습니다. 잠시 후 다시 시도해 주세요.' }, { status: 503 });
  }
}

export async function POST(request: Request) {
  if (process.env.DEALKEY_PUBLIC_CATALOG === '1') return signupOnCloudflare(request);

  const requestId = newRequestId();
  try {
    const body = (await request.json()) as { email?: string; password?: string; confirmPassword?: string; displayName?: string; referralCode?: string; utmSource?: string; utmMedium?: string; utmCampaign?: string };
    const parsedSignup = signupSchema.safeParse({
      email: body.email ?? '',
      password: body.password ?? '',
      confirmPassword: body.confirmPassword ?? '',
      displayName: body.displayName ?? '',
    });
    const parsedCode = referralCodeSchema.safeParse({ code: body.referralCode ?? '' });
    if (!parsedSignup.success || !parsedCode.success) {
      const error = !parsedSignup.success
        ? parsedSignup.error.issues[0]?.message ?? '이름, 이메일, 비밀번호를 확인해 주세요.'
        : '유효한 Referral Code를 입력해 주세요.';
      return NextResponse.json({ error, requestId }, { status: 400 });
    }
    const { email, password, displayName } = parsedSignup.data;
    const normalizedCode = parsedCode.data.code.toUpperCase();

    const mode = resolveRuntimeMode({ requireServiceRole: false });
    if (mode === 'demo') {
      const demoCode = DEMO_REFERRAL_CODES.find((code) => code.code === normalizedCode && code.status === 'active');
      if (!demoCode) return NextResponse.json({ error: '유효하지 않거나 만료된 Referral Code입니다.', requestId }, { status: 400 });
      return NextResponse.json({ message: `[DEMO] 가입이 완료되었습니다. ${normalizedCode} 추천인 귀속이 고정됩니다.`, requestId });
    }
    if (mode === 'unavailable') {
      return NextResponse.json({ error: '가입 시스템 설정이 완료되지 않았습니다.', requestId }, { status: 503 });
    }

    /**
     * 귀속(referral_relationships) 저장은 계정 생성만큼 중요하다.
     * 예전에는 signUp 성공 후 귀속 저장이 실패해도 auth 사용자가 그대로 남았고,
     * 그 계정은 주문 시 403이 되며 같은 이메일로 재가입도 불가능한 상태가 됐다.
     * 서비스 롤 키가 없으면 이 실패가 사실상 확정이므로 아예 시작하지 않는다.
     */
    if (!hasServiceRoleEnv()) {
      logServerError('web.auth.signup', requestId, new Error('service role key missing'), { stage: 'precheck' });
      return NextResponse.json({ error: '가입 처리를 완료할 수 없습니다. 잠시 후 다시 시도해 주세요.', requestId }, { status: 503 });
    }

    const adminClient = createServiceRoleSupabaseClient();

    // 추천 코드 조회는 서버 전용 클라이언트로 한다.
    // 예전에는 세션(익명) 클라이언트로 읽었고, 그래서 RLS가 anon에게
    // referral_codes 전체 SELECT를 허용해야만 했다 — 폐쇄몰의 초대코드 목록이
    // 공개 키로 열리는 상태였다. 이제 그 정책을 없앨 수 있다.
    const { data: referral } = await adminClient
      .from('referral_codes')
      .select('id, owner_user_id, starts_at, expires_at')
      .eq('code', normalizedCode)
      .eq('status', 'active')
      .maybeSingle();
    const now = Date.now();
    const withinWindow =
      referral &&
      (!referral.starts_at || new Date(referral.starts_at).getTime() <= now) &&
      (!referral.expires_at || new Date(referral.expires_at).getTime() >= now);
    if (!referral || !withinWindow) {
      return NextResponse.json({ error: '현재 사용할 수 없는 Referral Code입니다.', requestId }, { status: 400 });
    }

    // 호스티드 Supabase의 Confirm email 설정과 무관하게 폐쇄몰 가입자는
    // 초대코드 검증 직후 바로 로그인할 수 있어야 한다. 서비스 롤 전용
    // admin.createUser + email_confirm=true는 확인 메일을 발송하지 않는다.
    const { data, error } = await adminClient.auth.admin.createUser({
      email,
      password,
      email_confirm: true,
      user_metadata: { display_name: displayName },
    });
    if (error || !data.user) {
      return NextResponse.json({ error: error?.message ?? '회원가입에 실패했습니다.', requestId }, { status: 400 });
    }

    const { error: profileError } = await adminClient.from('profiles').upsert({ id: data.user.id, display_name: displayName, role: 'customer' });
    const { error: relationshipError } = profileError
      ? { error: null }
      : await adminClient.from('referral_relationships').insert({
          referred_user_id: data.user.id,
          referrer_user_id: referral.owner_user_id,
          referral_code_id: referral.id,
          source: 'link',
        });

    if (profileError || relationshipError) {
      logServerError('web.auth.signup', requestId, profileError ?? relationshipError, { stage: 'attach', userId: data.user.id });
      // 고아 계정을 남기지 않는다. 지우지 못하면 그 사실도 로그에 남긴다.
      const { error: deleteError } = await adminClient.auth.admin.deleteUser(data.user.id);
      if (deleteError) logServerError('web.auth.signup', requestId, deleteError, { stage: 'rollback_delete_user', userId: data.user.id });
      return NextResponse.json(
        { error: '회원 프로필 또는 Referral 귀속을 저장하지 못했습니다. 다시 시도해 주세요.', requestId },
        { status: 503 },
      );
    }

    // admin.createUser는 세션을 만들지 않으므로, 쿠키를 쓰는 서버 클라이언트로
    // 즉시 비밀번호 로그인을 수행해 기존 가입 UX(가입 후 상품 목록 이동)를 유지한다.
    const sessionClient = await createServerAppClient();
    const { data: sessionData, error: sessionError } = await sessionClient.auth.signInWithPassword({ email, password });
    if (sessionError || !sessionData.session) {
      logServerError('web.auth.signup', requestId, sessionError ?? new Error('signup session missing'), {
        stage: 'session',
        userId: data.user.id,
      });
      const { error: deleteError } = await adminClient.auth.admin.deleteUser(data.user.id);
      if (deleteError) logServerError('web.auth.signup', requestId, deleteError, { stage: 'rollback_delete_user', userId: data.user.id });
      return NextResponse.json({ error: '가입 후 로그인 세션을 만들지 못했습니다. 다시 시도해 주세요.', requestId }, { status: 503 });
    }

    await adminClient.from('analytics_events').insert({
      user_id: data.user.id,
      event_name: 'signup',
      referral_code: normalizedCode,
      referrer_user_id: referral.owner_user_id,
      utm_source: body.utmSource?.trim() || null,
      utm_medium: body.utmMedium?.trim() || null,
      utm_campaign: body.utmCampaign?.trim() || null,
      properties: { source: 'web' },
    });
    logServerEvent('web.auth.signup', requestId, { stage: 'done', userId: data.user.id, referralCode: normalizedCode });

    return NextResponse.json({
      message: '회원가입과 로그인이 완료되었습니다.',
      authenticated: true,
      requestId,
    });
  } catch (error) {
    logServerError('web.auth.signup', requestId, error, { stage: 'unhandled' });
    return NextResponse.json({ error: '회원가입을 처리하지 못했습니다.', requestId }, { status: 500 });
  }
}
