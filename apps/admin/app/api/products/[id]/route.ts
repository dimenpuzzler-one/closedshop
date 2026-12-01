import { NextResponse } from 'next/server';
import { randomUUID } from 'node:crypto';
import { logServerError } from '@closed-commerce/observability';
import { productUpdateSchema } from '@closed-commerce/validation';
import type { Json } from '@closed-commerce/db';
import { ApiError, demoResponse, failFromSupabase, readJson, withAdminParams, withCloudflareAdminParams } from '@/lib/route-handler';

const IMAGE_BUCKET = 'product-images';

/**
 * 상품 등록만 있고 수정·삭제가 없어서, 잘못 올린 상품은 DB를 직접 건드려야 했다.
 * 운영자가 테스트 상품을 지우거나 판매를 내릴 수 있어야 한다.
 */
const patchSupabase = withAdminParams<{ id: string }>(
  'admin.products.update',
  async ({ requestId, client, userId }, request, { id }) => {
    const parsed = productUpdateSchema.safeParse(await readJson(request));
    if (!parsed.success) {
      const flat = parsed.error.flatten();
      const summary = Object.entries(flat.fieldErrors)
        .map(([field, messages]) => `${field}: ${(messages ?? []).join(', ')}`)
        .join(' / ');
      throw new ApiError(400, `상품 수정값이 올바르지 않습니다. ${summary || flat.formErrors.join(' ')}`.trim(), 'validation_failed', flat);
    }

    if (parsed.data.shippingMode === 'paid' && (parsed.data.shippingFee === undefined || parsed.data.shippingFee <= 0)) {
      throw new ApiError(400, '배송비 입력을 선택한 경우 묶음당 배송비를 입력해 주세요.', 'shipping_fee_required');
    }

    const { data: before, error: readError } = await client
      .from('products')
      .select('id, slug, name, category, short_description, description, base_price, supply_cost, shipping_fee, shipping_bundle_quantity, home_sort_order, visibility, status')
      .eq('id', id)
      .maybeSingle();
    if (readError) failFromSupabase('상품을 조회하지 못했습니다.', readError, 'product_read_failed');
    if (!before) throw new ApiError(404, `상품을 찾을 수 없습니다: ${id}`, 'product_not_found');

    // DB의 기존 supply_cost 컬럼은 온라인가로 유지한다. RPC의 옛 키를 여기서
    // 변환해 live migration 없이도 기존 상품과 호환한다.
    const patch: Record<string, unknown> = { ...parsed.data };
    if (parsed.data.shippingMode !== undefined) {
      patch.shippingFee = parsed.data.shippingMode === 'free' ? 0 : parsed.data.shippingFee;
      delete patch.shippingMode;
    }
    if ('onlinePrice' in patch) {
      patch.supplyCost = patch.onlinePrice;
      delete patch.onlinePrice;
    }
    // 회원가를 바꾸면 주문에 사용되는 첫 옵션 가격도 함께 맞춘다.
    if (parsed.data.basePrice !== undefined) patch.optionPrice = parsed.data.basePrice;
    const { data: updated, error: updateError } = await client.rpc('admin_update_product', {
      p_product_id: id,
      p_patch: patch as Json,
    });
    if (updateError) {
      if (updateError.code === '23514') {
        throw new ApiError(400, updateError.message, 'stock_below_reserved');
      }
      if (updateError.code === 'P0002') {
        throw new ApiError(409, updateError.message, 'incomplete_product_data');
      }
      failFromSupabase('상품 정보를 수정하지 못했습니다.', updateError, 'product_update_failed');
    }
    if (!updated) throw new ApiError(500, '수정 결과를 다시 확인하지 못했습니다.', 'empty_update_result');

    await client.from('admin_audit_logs').insert({
      actor_user_id: userId,
      action: 'product_updated',
      entity_type: 'product',
      entity_id: id,
      before_data: before,
      after_data: { updated, requestId },
    });
    return NextResponse.json({ message: `"${before.name}" 상품이 수정되었습니다.`, product: updated, requestId });
  },
  { demo: (requestId) => demoResponse(requestId, { message: '상품 수정이 처리되었습니다.' }) },
);

const PATCH_COLUMNS = {
  name: 'name',
  category: 'category',
  shortDescription: 'short_description',
  description: 'description',
  basePrice: 'base_price',
  supplyCost: 'supply_cost',
  shippingFee: 'shipping_fee',
  shippingBundleQuantity: 'shipping_bundle_quantity',
  withdrawalRestriction: 'withdrawal_restriction',
  homeSortOrder: 'home_sort_order',
  visibility: 'visibility',
  status: 'status',
} as const;

const patchCloudflare = withCloudflareAdminParams<{ id: string }>(
  'admin.products.update.cloudflare',
  async ({ requestId, database, userId }, request, { id }) => {
    const parsed = productUpdateSchema.safeParse(await readJson(request));
    if (!parsed.success) {
      const flat = parsed.error.flatten();
      throw new ApiError(400, '상품 수정값이 올바르지 않습니다.', 'validation_failed', flat);
    }
    const input = parsed.data;
    if (input.shippingMode === 'paid' && (input.shippingFee === undefined || input.shippingFee <= 0)) {
      throw new ApiError(400, '배송비 입력을 선택한 경우 묶음당 배송비를 입력해 주세요.', 'shipping_fee_required');
    }
    const before = await database.prepare(
      'SELECT id, slug, name, category, short_description, description, base_price, supply_cost, shipping_fee, shipping_bundle_quantity, home_sort_order, withdrawal_restriction, visibility, status FROM products WHERE id = ? LIMIT 1',
    ).bind(id).first<Record<string, unknown>>();
    if (!before) throw new ApiError(404, `상품을 찾을 수 없습니다: ${id}`, 'product_not_found');

    const option = await database.prepare('SELECT id FROM product_options WHERE product_id = ? LIMIT 1').bind(id).first<{ id: string }>();
    const inventory = await database.prepare('SELECT reserved_quantity FROM inventory WHERE product_id = ? LIMIT 1').bind(id).first<{ reserved_quantity: number }>();
    if ((input.optionName !== undefined || input.optionValue !== undefined || input.basePrice !== undefined) && !option) {
      throw new ApiError(409, '수정할 상품 옵션을 찾지 못했습니다.', 'incomplete_product_data');
    }
    if (input.stock !== undefined && !inventory) throw new ApiError(409, '수정할 재고 정보를 찾지 못했습니다.', 'incomplete_product_data');

    const updates: Record<string, unknown> = {};
    for (const key of Object.keys(PATCH_COLUMNS) as (keyof typeof PATCH_COLUMNS)[]) {
      if (input[key as keyof typeof input] !== undefined) updates[PATCH_COLUMNS[key]] = input[key as keyof typeof input];
    }
    if (input.onlinePrice !== undefined) updates.supply_cost = input.onlinePrice;
    if (input.shippingMode !== undefined) updates.shipping_fee = input.shippingMode === 'free' ? 0 : input.shippingFee;
    const statements = [];
    const updateEntries = Object.entries(updates);
    if (updateEntries.length) {
      const setSql = updateEntries.map(([column]) => `${column} = ?`).join(', ');
      statements.push(database.prepare(`UPDATE products SET ${setSql}, updated_at = ? WHERE id = ?`).bind(...updateEntries.map(([, value]) => value), new Date().toISOString(), id));
    }
    const optionUpdates = [
      ...(input.optionName !== undefined ? [['name', input.optionName] as const] : []),
      ...(input.optionValue !== undefined ? [['value', input.optionValue] as const] : []),
      ...(input.basePrice !== undefined ? [['price', input.basePrice] as const] : []),
    ];
    if (optionUpdates.length) {
      statements.push(database.prepare(`UPDATE product_options SET ${optionUpdates.map(([column]) => `${column} = ?`).join(', ')} WHERE product_id = ?`)
        .bind(...optionUpdates.map(([, value]) => value), id));
    }
    if (input.stock !== undefined) {
      statements.push(database.prepare('UPDATE inventory SET quantity = ?, updated_at = ? WHERE product_id = ?').bind(input.stock, new Date().toISOString(), id));
    }
    const afterData = { ...input, shippingFee: input.shippingMode === 'free' ? 0 : input.shippingFee, requestId };
    statements.push(database.prepare('INSERT INTO admin_audit_logs (id, actor_user_id, action, entity_type, entity_id, before_data, after_data, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
      .bind(randomUUID(), userId, 'product_updated', 'product', id, JSON.stringify(before), JSON.stringify(afterData), new Date().toISOString()));

    try {
      await database.batch(statements);
    } catch (error) {
      const message = error instanceof Error ? error.message : '';
      if (/reserved_quantity|inventory.*check constraint/i.test(message)) {
        throw new ApiError(400, `이미 ${inventory?.reserved_quantity ?? 0}개가 주문에 예약되어 있어 재고를 그보다 낮출 수 없습니다.`, 'stock_below_reserved');
      }
      throw error;
    }

    const updated = await database.prepare(
      'SELECT p.id, p.slug, p.name, p.category, p.short_description AS shortDescription, p.description, p.base_price AS basePrice, p.supply_cost AS supplyCost, p.shipping_fee AS shippingFee, p.shipping_bundle_quantity AS shippingBundleQuantity, p.withdrawal_restriction AS withdrawalRestriction, p.home_sort_order AS homeSortOrder, p.visibility, p.status, po.name AS optionName, po.value AS optionValue, po.price AS optionPrice, i.quantity AS stock, i.reserved_quantity AS reservedStock FROM products p LEFT JOIN product_options po ON po.product_id = p.id LEFT JOIN inventory i ON i.product_id = p.id WHERE p.id = ? LIMIT 1',
    ).bind(id).first<Record<string, unknown>>();
    if (!updated) throw new ApiError(500, '수정 결과를 다시 확인하지 못했습니다.', 'empty_update_result');
    return NextResponse.json({ message: `"${String(before.name)}" 상품이 수정되었습니다.`, product: updated, requestId });
  },
);

export const PATCH = process.env.DEALKEY_ADMIN_CLOUDFLARE === '1' ? patchCloudflare : patchSupabase;

const deleteSupabase = withAdminParams<{ id: string }>(
  'admin.products.delete',
  async ({ requestId, client, userId }, _request, { id }) => {
    const { data: product, error: readError } = await client.from('products').select('id, slug, name, status').eq('id', id).maybeSingle();
    if (readError) failFromSupabase('상품을 조회하지 못했습니다.', readError, 'product_read_failed');
    if (!product) throw new ApiError(404, `상품을 찾을 수 없습니다: ${id}`, 'product_not_found');

    // 주문 이력이 있으면 삭제하면 안 된다(주문 스냅샷의 참조가 끊긴다).
    const { count: orderedCount, error: orderCheckError } = await client
      .from('order_items')
      .select('id', { count: 'exact', head: true })
      .eq('product_id', id);
    if (orderCheckError) failFromSupabase('주문 이력을 확인하지 못했습니다.', orderCheckError, 'order_check_failed');
    if ((orderedCount ?? 0) > 0) {
      throw new ApiError(
        409,
        `"${product.name}"은 주문 이력이 ${orderedCount}건 있어 삭제할 수 없습니다. 판매를 멈추려면 상태를 "판매 중지"로 바꿔 주세요.`,
        'product_has_orders',
      );
    }

    const { data: images } = await client.from('product_images').select('storage_path').eq('product_id', id);
    const paths = (images ?? []).map((image) => image.storage_path);
    if (paths.length) {
      const { error: storageError } = await client.storage.from(IMAGE_BUCKET).remove(paths);
      // Storage 정리 실패로 삭제 자체를 막지는 않되, 고아 파일이 남았다는 사실은 남긴다.
      if (storageError) logServerError('admin.products.delete', requestId, storageError, { stage: 'storage_remove', productId: id, paths });
    }

    // product_options / product_images / inventory는 FK가 on delete cascade다.
    const { error: deleteError } = await client.from('products').delete().eq('id', id);
    if (deleteError) failFromSupabase('상품을 삭제하지 못했습니다.', deleteError, 'product_delete_failed');

    await client.from('admin_audit_logs').insert({
      actor_user_id: userId,
      action: 'product_deleted',
      entity_type: 'product',
      entity_id: id,
      before_data: product,
      after_data: { removedImages: paths.length, requestId },
    });
    return NextResponse.json({ message: `"${product.name}" 상품이 삭제되었습니다.`, requestId });
  },
  { demo: (requestId) => demoResponse(requestId, { message: '상품 삭제가 처리되었습니다.' }) },
);

const deleteCloudflare = withCloudflareAdminParams<{ id: string }>(
  'admin.products.delete.cloudflare',
  async ({ requestId, database, productImages, userId }, _request, { id }) => {
    const product = await database.prepare('SELECT id, slug, name, status FROM products WHERE id = ? LIMIT 1').bind(id).first<{ id: string; slug: string; name: string; status: string }>();
    if (!product) throw new ApiError(404, `상품을 찾을 수 없습니다: ${id}`, 'product_not_found');
    const orderCount = await database.prepare('SELECT COUNT(*) AS count FROM order_items WHERE product_id = ?').bind(id).first<{ count: number }>();
    if ((orderCount?.count ?? 0) > 0) {
      throw new ApiError(409, `"${product.name}"은 주문 이력이 ${orderCount?.count}건 있어 삭제할 수 없습니다. 판매를 멈추려면 상태를 "판매 중지"로 바꿔 주세요.`, 'product_has_orders');
    }
    const { results: images } = await database.prepare('SELECT storage_path FROM product_images WHERE product_id = ?').bind(id).all<{ storage_path: string }>();
    const now = new Date().toISOString();
    await database.batch([
      database.prepare('DELETE FROM products WHERE id = ?').bind(id),
      database.prepare('INSERT INTO admin_audit_logs (id, actor_user_id, action, entity_type, entity_id, before_data, after_data, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
        .bind(randomUUID(), userId, 'product_deleted', 'product', id, JSON.stringify(product), JSON.stringify({ imageCount: images.length, requestId }), now),
    ]);
    let imageCleanupPending = false;
    if (images.length) {
      try {
        await productImages.delete(images.map((image) => image.storage_path));
      } catch (error) {
        imageCleanupPending = true;
        logServerError('admin.products.delete.cloudflare', requestId, error, { stage: 'r2_cleanup', productId: id, imageCount: images.length });
      }
    }
    return NextResponse.json({
      message: imageCleanupPending ? `"${product.name}" 상품은 삭제했지만 이미지 정리가 완료되지 않았습니다.` : `"${product.name}" 상품이 삭제되었습니다.`,
      imageCleanupPending,
      requestId,
    });
  },
);

export const DELETE = process.env.DEALKEY_ADMIN_CLOUDFLARE === '1' ? deleteCloudflare : deleteSupabase;
