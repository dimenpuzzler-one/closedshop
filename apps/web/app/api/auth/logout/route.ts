import { NextResponse } from 'next/server';
import { resolveRuntimeMode } from '@closed-commerce/db';
import { logServerError, newRequestId } from '@closed-commerce/observability';
import { createServerAppClient } from '@/lib/supabase-server';
import { createDealKeyAuth, toSafeAuthResponse } from '@/lib/cloudflare/dealkey-auth';
import { getAuthRuntimeBindings } from '@/lib/cloudflare/runtime-bindings';

export async function POST(request: Request) {
  const requestId = newRequestId();
  try {
    if (process.env.DEALKEY_PUBLIC_CATALOG === '1') {
      const bindings = getAuthRuntimeBindings();
      if (!bindings.authSecret) {
        return NextResponse.json({ error: '로그인 시스템 설정이 완료되지 않았습니다.' }, { status: 503 });
      }
      const result = await createDealKeyAuth({
        database: bindings.database,
        baseURL: bindings.baseURL,
        secret: bindings.authSecret,
      }).api.signOut({ headers: request.headers, asResponse: true });
      return toSafeAuthResponse(result, '로그아웃되었습니다.', '로그아웃하지 못했습니다.');
    }
    if (resolveRuntimeMode({ requireServiceRole: false }) !== 'supabase') {
      return NextResponse.json({ message: '로그아웃되었습니다.', requestId });
    }
    const supabase = await createServerAppClient();
    const { error } = await supabase.auth.signOut();
    if (error) {
      logServerError('web.auth.logout', requestId, error);
      return NextResponse.json({ error: '로그아웃하지 못했습니다.', requestId }, { status: 500 });
    }
    return NextResponse.json({ message: '로그아웃되었습니다.', requestId });
  } catch (error) {
    logServerError('web.auth.logout', requestId, error);
    return NextResponse.json({ error: '로그아웃하지 못했습니다.', requestId }, { status: 500 });
  }
}
