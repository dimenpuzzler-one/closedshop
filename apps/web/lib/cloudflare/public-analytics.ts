import { getAnalyticsRateLimiter, getCatalogDatabase } from '@/lib/cloudflare/runtime-bindings';

export interface PublicAnalyticsEvent {
  eventName: string;
  referralCode: string | null;
  utmSource: string | null;
  utmMedium: string | null;
  utmCampaign: string | null;
  properties: Record<string, string | number | boolean>;
}

export async function allowPublicAnalyticsEvent(ipAddress: string | null): Promise<boolean> {
  const { success } = await getAnalyticsRateLimiter().limit({ key: ipAddress || 'unknown' });
  return success;
}

/**
 * The catalog Worker has no customer identity database binding yet. Keep its
 * analytics events anonymous and in the isolated public projection database;
 * never accept a user ID from the request body.
 */
export async function recordPublicAnalyticsEvent(event: PublicAnalyticsEvent): Promise<void> {
  const result = await getCatalogDatabase()
    .prepare(`
      INSERT INTO anonymous_analytics_events (
        id, event_name, referral_code, utm_source, utm_medium, utm_campaign,
        properties, occurred_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `)
    .bind(
      crypto.randomUUID(),
      event.eventName,
      event.referralCode,
      event.utmSource,
      event.utmMedium,
      event.utmCampaign,
      JSON.stringify(event.properties),
      new Date().toISOString(),
    )
    .run();

  if (!result.success || result.meta?.changes !== 1) {
    throw new Error('Anonymous analytics insert did not affect exactly one row.');
  }
}
