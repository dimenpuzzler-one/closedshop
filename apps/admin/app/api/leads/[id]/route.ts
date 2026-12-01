import { NextResponse } from 'next/server';
import { leadUpdateSchema } from '@closed-commerce/validation';
import { randomUUID } from 'node:crypto';
import { ApiError, demoResponse, failFromSupabase, readJson, withAdminParams, withCloudflareAdminParams } from '@/lib/route-handler';

const patchSupabase = withAdminParams<{ id: string }>(
  'admin.leads.update',
  async ({ requestId, client, userId }, request, { id }) => {
    const parsed = leadUpdateSchema.safeParse(await readJson(request));
    if (!parsed.success) throw new ApiError(400, 'Lead 상태가 올바르지 않습니다.', 'validation_failed', parsed.error.flatten());

    const { data: before, error: readError } = await client.from('b2b_leads').select('id, status, company_name').eq('id', id).maybeSingle();
    if (readError) failFromSupabase('Lead를 조회하지 못했습니다.', readError, 'lead_read_failed');
    if (!before) throw new ApiError(404, `Lead를 찾을 수 없습니다: ${id}`, 'lead_not_found');

    const { error: updateError } = await client.from('b2b_leads').update({ status: parsed.data.status }).eq('id', id);
    if (updateError) failFromSupabase('Lead 상태를 변경하지 못했습니다.', updateError, 'lead_update_failed');

    await client.from('admin_audit_logs').insert({
      actor_user_id: userId,
      action: 'lead_status_changed',
      entity_type: 'b2b_lead',
      entity_id: id,
      before_data: before,
      after_data: { ...parsed.data, requestId },
    });
    return NextResponse.json({ message: `Lead 상태가 ${parsed.data.status}로 변경되었습니다.`, requestId });
  },
  { demo: (requestId) => demoResponse(requestId, { message: 'Lead 상태 변경이 처리되었습니다.' }) },
);

const patchCloudflare = withCloudflareAdminParams<{ id: string }>('admin.leads.update.cloudflare', async ({ requestId, database, userId }, request, { id }) => {
  const parsed = leadUpdateSchema.safeParse(await readJson(request));
  if (!parsed.success) throw new ApiError(400, 'Lead 상태가 올바르지 않습니다.', 'validation_failed', parsed.error.flatten());
  const before = await database.prepare('SELECT id, status, company_name FROM b2b_leads WHERE id = ? LIMIT 1').bind(id).first<{ id: string; status: string; company_name: string }>();
  if (!before) throw new ApiError(404, `Lead를 찾을 수 없습니다: ${id}`, 'lead_not_found');
  const now = new Date().toISOString();
  await database.batch([
    database.prepare('UPDATE b2b_leads SET status = ? WHERE id = ?').bind(parsed.data.status, id),
    database.prepare('INSERT INTO admin_audit_logs (id, actor_user_id, action, entity_type, entity_id, before_data, after_data, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
      .bind(randomUUID(), userId, 'lead_status_changed', 'b2b_lead', id, JSON.stringify(before), JSON.stringify({ ...parsed.data, requestId }), now),
  ]);
  return NextResponse.json({ message: `Lead 상태가 ${parsed.data.status}로 변경되었습니다.`, requestId });
});

export const PATCH = process.env.DEALKEY_ADMIN_CLOUDFLARE === '1' ? patchCloudflare : patchSupabase;
