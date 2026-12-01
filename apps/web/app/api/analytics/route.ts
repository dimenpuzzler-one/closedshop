import { NextResponse } from 'next/server';
import { hasSupabaseEnv } from '@closed-commerce/db';
import { createServerAppClient } from '@/lib/supabase-server';
import { allowPublicAnalyticsEvent, recordPublicAnalyticsEvent } from '@/lib/cloudflare/public-analytics';

function parseProperties(value: unknown): Record<string, string | number | boolean> | null {
  if (value === undefined) return {};
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;

  const entries = Object.entries(value);
  if (entries.length > 20) return null;
  const properties = Object.create(null) as Record<string, string | number | boolean>;
  for (const [key, item] of entries) {
    if (!/^[a-zA-Z0-9_.-]{1,64}$/.test(key) || key === '__proto__') return null;
    if (typeof item === 'string' && item.length <= 256) properties[key] = item;
    else if (typeof item === 'number' && Number.isFinite(item)) properties[key] = item;
    else if (typeof item === 'boolean') properties[key] = item;
    else return null;
  }
  return properties;
}

function optionalTrackedField(value: unknown): string | null | undefined {
  if (value === undefined || value === null || value === '') return null;
  if (typeof value !== 'string' || value.length > 100) return undefined;
  return value.trim() || null;
}

export async function POST(request: Request) {
  let body: { eventName?: unknown; referralCode?: unknown; utmSource?: unknown; utmMedium?: unknown; utmCampaign?: unknown; properties?: unknown };
  try {
    const parsed: unknown = await request.json();
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
      return NextResponse.json({ error: '요청 JSON이 올바르지 않습니다.' }, { status: 400 });
    }
    body = parsed;
  } catch {
    return NextResponse.json({ error: '요청 JSON이 올바르지 않습니다.' }, { status: 400 });
  }
  if (typeof body.eventName !== 'string' || !body.eventName.trim() || body.eventName.length > 80) {
    return NextResponse.json({ error: 'event가 올바르지 않습니다.' }, { status: 400 });
  }

  const utmSource = optionalTrackedField(body.utmSource);
  const utmMedium = optionalTrackedField(body.utmMedium);
  const utmCampaign = optionalTrackedField(body.utmCampaign);
  const properties = parseProperties(body.properties);
  const referralCode = body.referralCode === undefined || body.referralCode === null || body.referralCode === ''
    ? null
    : typeof body.referralCode === 'string' && body.referralCode.length <= 64
      ? body.referralCode.trim().toUpperCase() || null
      : undefined;
  if (!properties || referralCode === undefined || utmSource === undefined || utmMedium === undefined || utmCampaign === undefined) {
    return NextResponse.json({ error: 'analytics 필드가 올바르지 않습니다.' }, { status: 400 });
  }

  if (process.env.DEALKEY_PUBLIC_CATALOG === '1') {
    try {
      const allowed = await allowPublicAnalyticsEvent(request.headers.get('cf-connecting-ip'));
      if (!allowed) return NextResponse.json({ error: '요청이 너무 많습니다.' }, { status: 429 });
      await recordPublicAnalyticsEvent({
        eventName: body.eventName.trim(),
        referralCode,
        utmSource,
        utmMedium,
        utmCampaign,
        properties,
      });
      return NextResponse.json({ received: true });
    } catch {
      return NextResponse.json({ error: 'analytics event를 저장하지 못했습니다.' }, { status: 503 });
    }
  }

  if (!hasSupabaseEnv()) return NextResponse.json({ received: true, mode: 'demo' });
  const client = await createServerAppClient();
  const { data: user } = await client.auth.getUser();
  const { error } = await client.from('analytics_events').insert({ user_id: user.user?.id ?? null, event_name: body.eventName.trim(), referral_code: referralCode, utm_source: utmSource, utm_medium: utmMedium, utm_campaign: utmCampaign, properties });
  if (error) return NextResponse.json({ error: 'analytics event를 저장하지 못했습니다.' }, { status: 503 });
  return NextResponse.json({ received: true });
}
