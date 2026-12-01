import { NextResponse } from 'next/server';
import { logServerError } from '@closed-commerce/observability';
import { randomUUID } from 'node:crypto';
import { ApiError, demoResponse, failFromSupabase, withAdminParams, withCloudflareAdminParams } from '@/lib/route-handler';

const IMAGE_BUCKET = 'product-images';

/** 사진 한 장 삭제. Storage 파일도 함께 지운다. */
const deleteSupabase = withAdminParams<{ id: string; imageId: string }>(
  'admin.products.images.delete',
  async ({ requestId, client, userId }, _request, { id, imageId }) => {
    const { data: image, error: readError } = await client
      .from('product_images')
      .select('id, product_id, storage_path')
      .eq('id', imageId)
      .maybeSingle();
    if (readError) failFromSupabase('사진을 조회하지 못했습니다.', readError, 'image_read_failed');
    if (!image || image.product_id !== id) throw new ApiError(404, '해당 상품의 사진을 찾을 수 없습니다.', 'image_not_found');

    const { error: storageError } = await client.storage.from(IMAGE_BUCKET).remove([image.storage_path]);
    // 파일이 남더라도 목록에서는 지워야 한다. 고아 파일은 로그로만 남긴다.
    if (storageError) logServerError('admin.products.images.delete', requestId, storageError, { stage: 'storage_remove', imageId });

    const { error: deleteError } = await client.from('product_images').delete().eq('id', imageId);
    if (deleteError) failFromSupabase('사진을 삭제하지 못했습니다.', deleteError, 'image_delete_failed');

    await client.from('admin_audit_logs').insert({
      actor_user_id: userId,
      action: 'product_image_deleted',
      entity_type: 'product',
      entity_id: id,
      before_data: { imageId, storagePath: image.storage_path },
      after_data: { requestId },
    });
    return NextResponse.json({ message: '사진을 삭제했습니다.', requestId });
  },
  { demo: (requestId) => demoResponse(requestId, { message: '사진이 삭제되었습니다.' }) },
);

/** 이 사진을 대표 이미지(썸네일)로 지정한다. sort_order 0이 썸네일이다. */
const patchSupabase = withAdminParams<{ id: string; imageId: string }>(
  'admin.products.images.thumbnail',
  async ({ requestId, client, userId }, _request, { id, imageId }) => {
    const { data: images, error: readError } = await client
      .from('product_images')
      .select('id, sort_order')
      .eq('product_id', id)
      .order('sort_order');
    if (readError) failFromSupabase('사진 목록을 조회하지 못했습니다.', readError, 'image_read_failed');
    const target = (images ?? []).find((image) => image.id === imageId);
    if (!target) throw new ApiError(404, '해당 상품의 사진을 찾을 수 없습니다.', 'image_not_found');

    // 대상만 0으로 두고 나머지는 1부터 다시 매긴다.
    const rest = (images ?? []).filter((image) => image.id !== imageId);
    const updates = [{ id: imageId, sort_order: 0 }, ...rest.map((image, index) => ({ id: image.id, sort_order: index + 1 }))];
    for (const update of updates) {
      const { error } = await client.from('product_images').update({ sort_order: update.sort_order }).eq('id', update.id);
      if (error) failFromSupabase('대표 사진을 변경하지 못했습니다.', error, 'image_sort_update_failed');
    }

    // 순서만 바꾸면 화면은 그대로다. 고객몰은 role로 대표 사진을 고르므로 용도도 함께 바꾼다.
    // 다른 대표 사진을 내리지는 않는다 - 상세 상단 갤러리는 여러 장을 지원한다.
    const { error: roleError } = await client.from('product_images').update({ role: 'thumbnail' }).eq('id', imageId);
    if (roleError) failFromSupabase('대표 사진으로 지정하지 못했습니다.', roleError, 'image_role_update_failed');

    await client.from('admin_audit_logs').insert({
      actor_user_id: userId,
      action: 'product_thumbnail_changed',
      entity_type: 'product',
      entity_id: id,
      after_data: { imageId, requestId },
    });
    return NextResponse.json({ message: '대표 사진을 변경했습니다.', requestId });
  },
  { demo: (requestId) => demoResponse(requestId, { message: '대표 사진이 변경되었습니다.' }) },
);

const deleteCloudflare = withCloudflareAdminParams<{ id: string; imageId: string }>(
  'admin.products.images.delete.cloudflare',
  async ({ requestId, database, productImages, userId }, _request, { id, imageId }) => {
    const image = await database.prepare('SELECT id, product_id, storage_path FROM product_images WHERE id = ? LIMIT 1').bind(imageId).first<{ id: string; product_id: string; storage_path: string }>();
    if (!image || image.product_id !== id) throw new ApiError(404, '해당 상품의 사진을 찾을 수 없습니다.', 'image_not_found');
    const now = new Date().toISOString();
    await database.batch([
      database.prepare('DELETE FROM product_images WHERE id = ?').bind(imageId),
      database.prepare('INSERT INTO admin_audit_logs (id, actor_user_id, action, entity_type, entity_id, before_data, after_data, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
        .bind(randomUUID(), userId, 'product_image_deleted', 'product', id, JSON.stringify({ imageId, storagePath: image.storage_path }), JSON.stringify({ requestId }), now),
    ]);
    let cleanupPending = false;
    try {
      await productImages.delete(image.storage_path);
    } catch (error) {
      cleanupPending = true;
      logServerError('admin.products.images.delete.cloudflare', requestId, error, { stage: 'r2_cleanup', imageId });
    }
    return NextResponse.json({ message: cleanupPending ? '사진 정보는 삭제했지만 R2 파일 정리가 완료되지 않았습니다.' : '사진을 삭제했습니다.', cleanupPending, requestId });
  },
);

const patchCloudflare = withCloudflareAdminParams<{ id: string; imageId: string }>(
  'admin.products.images.thumbnail.cloudflare',
  async ({ requestId, database, userId }, _request, { id, imageId }) => {
    const { results: images } = await database.prepare('SELECT id, sort_order FROM product_images WHERE product_id = ? ORDER BY sort_order').bind(id).all<{ id: string; sort_order: number }>();
    const target = images.find((image) => image.id === imageId);
    if (!target) throw new ApiError(404, '해당 상품의 사진을 찾을 수 없습니다.', 'image_not_found');
    const reordered = [{ id: imageId, sort_order: 0 }, ...images.filter((image) => image.id !== imageId).map((image, index) => ({ id: image.id, sort_order: index + 1 }))];
    const now = new Date().toISOString();
    await database.batch([
      database.prepare('UPDATE product_images SET sort_order = sort_order + (SELECT COALESCE(MAX(sort_order), 0) + COUNT(*) + 1 FROM product_images WHERE product_id = ?) WHERE product_id = ?').bind(id, id),
      ...reordered.map((image) => database.prepare('UPDATE product_images SET sort_order = ?, role = CASE WHEN id = ? THEN ? ELSE role END WHERE id = ?').bind(image.sort_order, imageId, 'thumbnail', image.id)),
      database.prepare('INSERT INTO admin_audit_logs (id, actor_user_id, action, entity_type, entity_id, after_data, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
        .bind(randomUUID(), userId, 'product_thumbnail_changed', 'product', id, JSON.stringify({ imageId, requestId }), now),
    ]);
    return NextResponse.json({ message: '대표 사진을 변경했습니다.', requestId });
  },
);

const useCloudflare = process.env.DEALKEY_ADMIN_CLOUDFLARE === '1';
export const DELETE = useCloudflare ? deleteCloudflare : deleteSupabase;
export const PATCH = useCloudflare ? patchCloudflare : patchSupabase;
