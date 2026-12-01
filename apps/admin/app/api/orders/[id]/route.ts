import { NextResponse } from 'next/server';
import { randomUUID } from 'node:crypto';
import { orderUpdateSchema } from '@closed-commerce/validation';
import { logServerError } from '@closed-commerce/observability';
import { ApiError, demoResponse, failFromSupabase, readJson, withAdminParams, withCloudflareAdminParams } from '@/lib/route-handler';

const ALLOWED_TRANSITIONS: Record<string, ReadonlySet<string>> = {
  pending: new Set(['cancelled']),
  payment_pending: new Set(['cancelled']),
  paid: new Set(['preparing']),
  preparing: new Set(['shipped']),
  shipped: new Set(['delivered']),
};

const patchSupabase = withAdminParams<{ id: string }>(
  'admin.orders.update',
  async ({ requestId, client, userId }, request, { id }) => {
    const parsed = orderUpdateSchema.safeParse(await readJson(request));
    if (!parsed.success) throw new ApiError(400, '주문 상태가 올바르지 않습니다.', 'validation_failed', parsed.error.flatten());

    const { data: before, error: readError } = await client
      .from('orders')
      .select('id, status, order_number, shipped_at, delivered_at, cancelled_at, refunded_at')
      .eq('id', id)
      .maybeSingle();
    if (readError) failFromSupabase('주문을 조회하지 못했습니다.', readError, 'order_read_failed');
    if (!before) throw new ApiError(404, `주문을 찾을 수 없습니다: ${id}`, 'order_not_found');

    const nextStatus = parsed.data.status;
    if (nextStatus !== before.status && !ALLOWED_TRANSITIONS[before.status]?.has(nextStatus)) {
      throw new ApiError(
        409,
        `주문 상태를 ${before.status}에서 ${nextStatus}(으)로 바로 변경할 수 없습니다. 취소·환불은 실제 PG 처리 경로를 사용해야 합니다.`,
        'invalid_order_transition',
      );
    }

    const now = new Date().toISOString();
    const orderUpdate: { status: string; shipped_at?: string; delivered_at?: string; cancelled_at?: string; refunded_at?: string } = {
      status: parsed.data.status,
    };
    if (parsed.data.status === 'shipped') orderUpdate.shipped_at = now;
    if (parsed.data.status === 'delivered') orderUpdate.delivered_at = now;
    if (parsed.data.status === 'cancelled') orderUpdate.cancelled_at = now;
    if (parsed.data.status === 'refunded') orderUpdate.refunded_at = now;

    const { error: updateError } = await client.from('orders').update(orderUpdate).eq('id', id);
    if (updateError) failFromSupabase('주문 상태를 변경하지 못했습니다.', updateError, 'order_update_failed');

    let shipmentError: unknown;
    if (parsed.data.status === 'shipped') {
      const result = await client.from('shipments').upsert({
        order_id: id,
        shipping_company: parsed.data.shippingCompany,
        tracking_number: parsed.data.trackingNumber,
        status: 'shipped',
        shipped_at: now,
        delivered_at: null,
      }, { onConflict: 'order_id' });
      shipmentError = result.error;
    } else if (parsed.data.status === 'delivered') {
      // 배송완료 처리에서 택배사·운송장 값을 null로 덮어쓰던 기존 upsert를 피한다.
      const result = await client
        .from('shipments')
        .update({ status: 'delivered', delivered_at: now })
        .eq('order_id', id)
        .select('id')
        .maybeSingle();
      shipmentError = result.error ?? (result.data ? null : new Error('배송 정보가 없습니다.'));
    }
    if (shipmentError) {
      logServerError('admin.orders.update', requestId, shipmentError, { stage: 'shipment_write', orderId: id });
      const { error: rollbackError } = await client.from('orders').update({
        status: before.status,
        shipped_at: before.shipped_at,
        delivered_at: before.delivered_at,
        cancelled_at: before.cancelled_at,
        refunded_at: before.refunded_at,
      }).eq('id', id);
      if (rollbackError) logServerError('admin.orders.update', requestId, rollbackError, { stage: 'order_rollback', orderId: id });
      throw new ApiError(500, '배송 정보를 저장하지 못해 주문 상태 변경을 취소했습니다.', 'shipment_write_failed');
    }

    const wasClosed = before.status === 'cancelled' || before.status === 'refunded';
    const isClosing = parsed.data.status === 'cancelled' || parsed.data.status === 'refunded';

    if (isClosing) {
      const { error: commissionError } = await client
        .from('commissions')
        .update({ status: 'reversed' })
        .eq('order_id', id)
        .in('status', ['pending', 'approved', 'payable']);
      if (commissionError) logServerError('admin.orders.update', requestId, commissionError, { stage: 'commission_reverse', orderId: id });
    }

    if (isClosing && !wasClosed) {
      const { data: items, error: itemsError } = await client.from('order_items').select('product_id, quantity').eq('order_id', id);
      if (itemsError) logServerError('admin.orders.update', requestId, itemsError, { stage: 'items_read', orderId: id });
      const results = await Promise.all(
        (items ?? []).map((item) => client.rpc('release_inventory', { p_product_id: item.product_id, p_quantity: item.quantity })),
      );
      // 예전에는 결과를 버려서 재고가 안 풀려도 아무도 몰랐다.
      results.forEach((result, index) => {
        if (result.error) {
          logServerError('admin.orders.update', requestId, result.error, { stage: 'release_inventory', orderId: id, itemIndex: index });
        }
      });
    }

    await client.from('admin_audit_logs').insert({
      actor_user_id: userId,
      action: 'order_status_changed',
      entity_type: 'order',
      entity_id: id,
      before_data: before,
      after_data: { ...orderUpdate, order_number: before.order_number, requestId },
    });
    return NextResponse.json({ message: `주문 상태가 ${parsed.data.status}로 변경되었습니다.`, requestId });
  },
  { demo: (requestId) => demoResponse(requestId, { message: '관리자 상태 변경이 처리되었습니다.' }) },
);

const patchCloudflare = withCloudflareAdminParams<{ id: string }>('admin.orders.update.cloudflare', async ({ requestId, database, userId }, request, { id }) => {
  const parsed = orderUpdateSchema.safeParse(await readJson(request));
  if (!parsed.success) throw new ApiError(400, '주문 상태가 올바르지 않습니다.', 'validation_failed', parsed.error.flatten());
  const before = await database.prepare('SELECT id, status, order_number, shipped_at, delivered_at, cancelled_at, refunded_at FROM orders WHERE id = ? LIMIT 1').bind(id).first<{
    id: string; status: string; order_number: string; shipped_at: string | null; delivered_at: string | null; cancelled_at: string | null; refunded_at: string | null;
  }>();
  if (!before) throw new ApiError(404, `주문을 찾을 수 없습니다: ${id}`, 'order_not_found');
  const nextStatus = parsed.data.status;
  if (nextStatus === before.status || !ALLOWED_TRANSITIONS[before.status]?.has(nextStatus)) {
    throw new ApiError(409, `주문 상태를 ${before.status}에서 ${nextStatus}(으)로 변경할 수 없습니다. 환불은 PG 환불 경로를 사용해야 합니다.`, 'invalid_order_transition');
  }
  if (before.status === 'payment_pending' && nextStatus === 'cancelled') {
    const payment = await database.prepare('SELECT status FROM payments WHERE order_id = ? LIMIT 1').bind(id).first<{ status: string }>();
    if (payment && payment.status !== 'pending') throw new ApiError(409, '결제 상태가 대기 중이 아니므로 관리자 취소를 진행할 수 없습니다.', 'payment_not_pending');
  }
  if (nextStatus === 'delivered') {
    const shipment = await database.prepare("SELECT id FROM shipments WHERE order_id = ? AND status = 'shipped' LIMIT 1").bind(id).first<{ id: string }>();
    if (!shipment) throw new ApiError(409, '배송 정보가 없거나 배송 중 상태가 아닙니다.', 'shipment_missing');
  }
  const now = new Date().toISOString();
  const updates = {
    status: nextStatus,
    shipped_at: nextStatus === 'shipped' ? now : before.shipped_at,
    delivered_at: nextStatus === 'delivered' ? now : before.delivered_at,
    cancelled_at: nextStatus === 'cancelled' ? now : before.cancelled_at,
    refunded_at: before.refunded_at,
  };
  const statements = [
    database.prepare('UPDATE orders SET status = ?, shipped_at = ?, delivered_at = ?, cancelled_at = ?, refunded_at = ?, updated_at = ? WHERE id = ? AND status = ?')
      .bind(updates.status, updates.shipped_at, updates.delivered_at, updates.cancelled_at, updates.refunded_at, now, id, before.status),
  ];
  if (nextStatus === 'shipped') {
    statements.push(database.prepare(`INSERT INTO shipments (id, order_id, shipping_company, tracking_number, status, shipped_at, delivered_at, created_at)
      SELECT ?, id, ?, ?, 'shipped', ?, NULL, ? FROM orders WHERE id = ? AND status = 'shipped' AND updated_at = ?
      ON CONFLICT(order_id) DO UPDATE SET shipping_company = excluded.shipping_company, tracking_number = excluded.tracking_number, status = 'shipped', shipped_at = excluded.shipped_at, delivered_at = NULL`)
      .bind(randomUUID(), parsed.data.shippingCompany ?? null, parsed.data.trackingNumber ?? null, now, now, id, now));
  } else if (nextStatus === 'delivered') {
    statements.push(database.prepare("UPDATE shipments SET status = 'delivered', delivered_at = ? WHERE order_id = ? AND status = 'shipped' AND EXISTS (SELECT 1 FROM orders WHERE id = ? AND status = 'delivered' AND updated_at = ?)")
      .bind(now, id, id, now));
  } else if (nextStatus === 'cancelled') {
    statements.push(database.prepare("UPDATE payments SET status = 'cancelled', cancelled_at = ? WHERE order_id = ? AND status = 'pending' AND EXISTS (SELECT 1 FROM orders WHERE id = ? AND status = 'cancelled' AND updated_at = ?)")
      .bind(now, id, id, now));
    statements.push(database.prepare("UPDATE commissions SET status = 'reversed' WHERE order_id = ? AND status IN ('pending', 'approved', 'payable') AND EXISTS (SELECT 1 FROM orders WHERE id = ? AND status = 'cancelled' AND updated_at = ?)")
      .bind(id, id, now));
  }
  statements.push(database.prepare('INSERT INTO admin_audit_logs (id, actor_user_id, action, entity_type, entity_id, before_data, after_data, created_at) SELECT ?, ?, ?, ?, ?, ?, ?, ? WHERE EXISTS (SELECT 1 FROM orders WHERE id = ? AND status = ? AND updated_at = ?)')
    .bind(randomUUID(), userId, 'order_status_changed', 'order', id, JSON.stringify(before), JSON.stringify({ ...updates, order_number: before.order_number, requestId }), now, id, nextStatus, now));
  const results = await database.batch(statements);
  const updateResult = results[0] as { meta?: { changes?: number } } | undefined;
  if (updateResult?.meta?.changes === 0) throw new ApiError(409, '다른 관리자가 주문 상태를 먼저 변경했습니다. 새로고침 후 확인해 주세요.', 'order_state_changed');
  if (nextStatus === 'delivered') {
    const shipment = await database.prepare("SELECT id FROM shipments WHERE order_id = ? AND status = 'delivered'").bind(id).first<{ id: string }>();
    if (!shipment) throw new ApiError(409, '배송 정보가 없거나 배송 완료 처리에 실패했습니다.', 'shipment_missing');
  }
  return NextResponse.json({ message: `주문 상태가 ${nextStatus}로 변경되었습니다.`, requestId });
});

export const PATCH = process.env.DEALKEY_ADMIN_CLOUDFLARE === '1' ? patchCloudflare : patchSupabase;
