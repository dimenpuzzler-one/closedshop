import { NextResponse } from 'next/server';
import { randomUUID } from 'node:crypto';
import { referralCreateSchema } from '@closed-commerce/validation';
import { ApiError, demoResponse, failFromSupabase, readJson, withAdmin, withCloudflareAdmin } from '@/lib/route-handler';

const postSupabase = withAdmin(
  'admin.referrals.create',
  async ({ requestId, client, userId }, request) => {
    const parsed = referralCreateSchema.safeParse(await readJson(request));
    if (!parsed.success) {
      throw new ApiError(400, 'Referral Code 입력값이 올바르지 않습니다.', 'validation_failed', parsed.error.flatten());
    }
    const code = parsed.data.code.toUpperCase();
    const { data: created, error } = await client
      .from('referral_codes')
      .insert({
        code,
        owner_user_id: parsed.data.ownerUserId,
        // 코드만 쌓이면 어느 게 릴스 광고용이고 어느 게 지인용인지 알 수 없다.
        label: parsed.data.label?.trim() || null,
        campaign_id: parsed.data.campaignId ?? null,
        status: 'active',
      })
      .select('id, code')
      .single();
    if (error || !created) {
      if (error?.code === '23505') throw new ApiError(409, `이미 존재하는 Referral Code입니다: ${code}`, 'duplicate_code');
      if (error?.code === '23503') throw new ApiError(400, '해당 User ID의 프로필이 없습니다. 먼저 회원 가입이 되어 있어야 합니다.', 'owner_not_found');
      failFromSupabase('Referral Code를 생성하지 못했습니다.', error, 'referral_insert_failed');
    }

    await client.from('admin_audit_logs').insert({
      actor_user_id: userId,
      action: 'referral_code_created',
      entity_type: 'referral_code',
      entity_id: created.id,
      after_data: { ...parsed.data, requestId },
    });
    return NextResponse.json({ message: `Referral Code ${created.code}가 생성되었습니다.`, code: created, requestId });
  },
  { demo: (requestId) => demoResponse(requestId, { message: 'Referral Code가 생성되었습니다.' }) },
);

const postCloudflare = withCloudflareAdmin('admin.referrals.create.cloudflare', async ({ requestId, database, userId }, request) => {
  const parsed = referralCreateSchema.safeParse(await readJson(request));
  if (!parsed.success) throw new ApiError(400, 'Referral Code 입력값이 올바르지 않습니다.', 'validation_failed', parsed.error.flatten());
  const code = parsed.data.code.toUpperCase();
  const duplicate = await database.prepare('SELECT id FROM referral_codes WHERE code = ? LIMIT 1').bind(code).first<{ id: string }>();
  if (duplicate) throw new ApiError(409, `이미 존재하는 Referral Code입니다: ${code}`, 'duplicate_code');
  const owner = await database.prepare('SELECT id FROM profiles WHERE id = ? LIMIT 1').bind(parsed.data.ownerUserId).first<{ id: string }>();
  if (!owner) throw new ApiError(400, '해당 User ID의 프로필이 없습니다. 먼저 회원 가입이 되어 있어야 합니다.', 'owner_not_found');
  if (parsed.data.campaignId) {
    const campaign = await database.prepare('SELECT id FROM referral_campaigns WHERE id = ? LIMIT 1').bind(parsed.data.campaignId).first<{ id: string }>();
    if (!campaign) throw new ApiError(400, 'Referral 캠페인을 찾을 수 없습니다.', 'campaign_not_found');
  }
  const id = randomUUID();
  const now = new Date().toISOString();
  try {
    await database.batch([
      database.prepare('INSERT INTO referral_codes (id, code, owner_user_id, campaign_id, status, starts_at, expires_at, created_at, label) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
        .bind(id, code, parsed.data.ownerUserId, parsed.data.campaignId ?? null, 'active', null, null, now, parsed.data.label?.trim() || null),
      database.prepare('INSERT INTO admin_audit_logs (id, actor_user_id, action, entity_type, entity_id, after_data, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
        .bind(randomUUID(), userId, 'referral_code_created', 'referral_code', id, JSON.stringify({ ...parsed.data, code, requestId }), now),
    ]);
  } catch (error) {
    const duplicateAfterRace = await database.prepare('SELECT id FROM referral_codes WHERE code = ? LIMIT 1').bind(code).first<{ id: string }>().catch(() => null);
    if (duplicateAfterRace) throw new ApiError(409, `이미 존재하는 Referral Code입니다: ${code}`, 'duplicate_code');
    throw error;
  }
  return NextResponse.json({ message: `Referral Code ${code}가 생성되었습니다.`, code: { id, code }, requestId });
});

export const POST = process.env.DEALKEY_ADMIN_CLOUDFLARE === '1' ? postCloudflare : postSupabase;
