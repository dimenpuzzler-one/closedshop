import { NextResponse } from 'next/server';
import { createDealKeyAuth } from '@/lib/cloudflare/dealkey-auth';
import { getAuthRuntimeBindings } from '@/lib/cloudflare/runtime-bindings';

export async function GET(request: Request) {
  if (process.env.DEALKEY_PUBLIC_CATALOG !== '1') {
    return NextResponse.json({ error: 'Not found' }, { status: 404 });
  }
  const bindings = getAuthRuntimeBindings();
  if (!bindings.authSecret) return NextResponse.json({ error: '로그인 시스템 설정이 완료되지 않았습니다.' }, { status: 503 });

  const path = new URL(request.url).pathname.replace(/^\/api\/auth/, '') || '/';
  if (path !== '/get-session') return NextResponse.json({ error: 'Not found' }, { status: 404 });

  const session = await createDealKeyAuth({
    database: bindings.database,
    baseURL: bindings.baseURL,
    secret: bindings.authSecret,
  }).api.getSession({ headers: request.headers });
  const user = session?.user;
  return NextResponse.json({
    authenticated: Boolean(user?.id),
    user: user ? { id: user.id, email: user.email, name: user.name } : null,
    expiresAt: session?.session.expiresAt.toISOString() ?? null,
  }, { headers: { 'cache-control': 'no-store' } });
}
