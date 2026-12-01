import type { D1Database } from './d1-types';

export type ActiveReferral = {
  id: string;
  owner_user_id: string;
  campaign_id: string | null;
  starts_at: string | null;
  expires_at: string | null;
};

export async function findActiveReferral(
  database: D1Database,
  code: string,
  now = Date.now(),
): Promise<ActiveReferral | null> {
  const referral = await database.prepare(`
    SELECT r.id, r.owner_user_id, r.campaign_id, r.starts_at, r.expires_at
    FROM referral_codes r
    JOIN profiles p ON p.id = r.owner_user_id
    WHERE r.code = ? AND r.status = 'active'
    LIMIT 1
  `).bind(code).first<ActiveReferral>();
  if (!referral || !referral.owner_user_id) return null;

  const startsAt = referral.starts_at ? Date.parse(referral.starts_at) : null;
  const expiresAt = referral.expires_at ? Date.parse(referral.expires_at) : null;
  if ((startsAt !== null && (!Number.isFinite(startsAt) || startsAt > now))
    || (expiresAt !== null && (!Number.isFinite(expiresAt) || expiresAt < now))) return null;
  return referral;
}
