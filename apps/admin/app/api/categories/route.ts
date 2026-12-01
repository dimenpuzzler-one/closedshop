import { NextResponse } from 'next/server';
import { categoryCreateSchema, categorySortOrderUpdateSchema } from '@closed-commerce/validation';
import { randomUUID } from 'node:crypto';
import { ApiError, demoResponse, failFromSupabase, readJson, withAdmin, withCloudflareAdmin } from '@/lib/route-handler';

const postSupabase = withAdmin(
  'admin.categories.create',
  async ({ requestId, client, userId }, request) => {
    const parsed = categoryCreateSchema.safeParse(await readJson(request));
    if (!parsed.success) {
      throw new ApiError(400, '카테고리 정보가 올바르지 않습니다.', 'validation_failed', parsed.error.flatten());
    }
    const { name, parentName, sortOrder } = parsed.data;

    // 소분류로 만들려면 대분류가 실제로 있어야 한다.
    let parentId: string | null = null;
    if (parentName) {
      const { data: parent, error: parentError } = await client
        .from('product_categories')
        .select('id, parent_id')
        .eq('name', parentName)
        .maybeSingle();
      if (parentError) failFromSupabase('상위 카테고리를 확인하지 못했습니다.', parentError, 'category_parent_read_failed');
      if (!parent) throw new ApiError(400, `"${parentName}" 대분류를 찾을 수 없습니다.`, 'category_parent_not_found');
      if (parent.parent_id) {
        throw new ApiError(400, '카테고리는 2단계까지만 만들 수 있습니다. 소분류 아래에는 더 만들 수 없습니다.', 'category_depth_exceeded');
      }
      parentId = parent.id;
    }

    const { error } = await client
      .from('product_categories')
      .insert({ name, sort_order: sortOrder ?? 100, parent_id: parentId });
    if (error) {
      // 23505 = unique_violation. 같은 이름을 두 번 만드는 건 사고가 아니라 흔한 실수다.
      if (error.code === '23505') throw new ApiError(409, `"${name}" 카테고리는 이미 있습니다.`, 'category_exists');
      // 트리거가 3단계를 막으면 check_violation으로 온다.
      if (error.code === '23514') throw new ApiError(400, error.message, 'category_depth_exceeded');
      failFromSupabase('카테고리를 추가하지 못했습니다.', error, 'category_insert_failed');
    }

    await client.from('admin_audit_logs').insert({
      actor_user_id: userId,
      action: 'category_created',
      entity_type: 'product_category',
      after_data: { name, parentName: parentName ?? null, sortOrder: sortOrder ?? 100, requestId },
    });
    return NextResponse.json({ message: `"${name}" 카테고리를 추가했습니다.`, requestId });
  },
  { demo: (requestId) => demoResponse(requestId, { message: '카테고리가 추가되었습니다.' }) },
);

const patchSupabase = withAdmin(
  'admin.categories.sort_order_update',
  async ({ requestId, client, userId }, request) => {
    const parsed = categorySortOrderUpdateSchema.safeParse(await readJson(request));
    if (!parsed.success) {
      throw new ApiError(400, '카테고리 정렬 정보가 올바르지 않습니다.', 'validation_failed', parsed.error.flatten());
    }
    const { name, sortOrder } = parsed.data;
    const { data: before, error: readError } = await client
      .from('product_categories')
      .select('name, sort_order, parent_id')
      .eq('name', name)
      .maybeSingle();
    if (readError) failFromSupabase('카테고리를 확인하지 못했습니다.', readError, 'category_read_failed');
    if (!before) throw new ApiError(404, '카테고리를 찾을 수 없습니다.', 'category_not_found');

    const { error } = await client
      .from('product_categories')
      .update({ sort_order: sortOrder })
      .eq('name', name);
    if (error) failFromSupabase('카테고리 순서를 저장하지 못했습니다.', error, 'category_sort_order_update_failed');

    await client.from('admin_audit_logs').insert({
      actor_user_id: userId,
      action: 'category_sort_order_updated',
      entity_type: 'product_category',
      before_data: { name, sortOrder: before.sort_order, parentId: before.parent_id, requestId },
      after_data: { name, sortOrder },
    });
    return NextResponse.json({ message: `"${name}" 카테고리 순서를 저장했습니다.`, requestId });
  },
  { demo: (requestId) => demoResponse(requestId, { message: '카테고리 순서를 저장했습니다.' }) },
);

/**
 * 카테고리를 지워도 상품은 그대로 둔다(products.category는 text).
 * 상품이 붙어 있으면 지우지 않고 막는다 — 지운 뒤 상품이 어느 분류에도 안 잡히면
 * 운영자는 원인을 알 수 없다.
 */
const deleteSupabase = withAdmin(
  'admin.categories.delete',
  async ({ requestId, client, userId }, request) => {
    const body = (await readJson(request)) as { name?: unknown };
    const name = typeof body.name === 'string' ? body.name.trim() : '';
    if (!name) throw new ApiError(400, '삭제할 카테고리 이름이 없습니다.', 'category_name_required');

    // 하위 카테고리가 붙어 있으면 먼저 정리해야 한다. FK가 restrict라 어차피 실패한다.
    const { data: self } = await client.from('product_categories').select('id').eq('name', name).maybeSingle();
    if (self) {
      const { count: childCount } = await client
        .from('product_categories')
        .select('id', { count: 'exact', head: true })
        .eq('parent_id', self.id);
      if ((childCount ?? 0) > 0) {
        throw new ApiError(
          409,
          `"${name}" 아래에 소분류 ${childCount}개가 있습니다. 소분류를 먼저 삭제해 주세요.`,
          'category_has_children',
        );
      }
    }

    const { count, error: countError } = await client
      .from('products')
      .select('id', { count: 'exact', head: true })
      .eq('category', name);
    if (countError) failFromSupabase('카테고리에 속한 상품을 확인하지 못했습니다.', countError, 'product_count_failed');
    if ((count ?? 0) > 0) {
      throw new ApiError(
        409,
        `"${name}" 카테고리에 상품 ${count}개가 있습니다. 상품의 카테고리를 먼저 바꾼 뒤 삭제해 주세요.`,
        'category_in_use',
      );
    }

    const { error } = await client.from('product_categories').delete().eq('name', name);
    if (error) failFromSupabase('카테고리를 삭제하지 못했습니다.', error, 'category_delete_failed');

    await client.from('admin_audit_logs').insert({
      actor_user_id: userId,
      action: 'category_deleted',
      entity_type: 'product_category',
      before_data: { name, requestId },
    });
    return NextResponse.json({ message: `"${name}" 카테고리를 삭제했습니다.`, requestId });
  },
  { demo: (requestId) => demoResponse(requestId, { message: '카테고리가 삭제되었습니다.' }) },
);

const postCloudflare = withCloudflareAdmin('admin.categories.create.cloudflare', async ({ requestId, database, userId }, request) => {
  const parsed = categoryCreateSchema.safeParse(await readJson(request));
  if (!parsed.success) throw new ApiError(400, '카테고리 정보가 올바르지 않습니다.', 'validation_failed', parsed.error.flatten());
  const { name, parentName, sortOrder } = parsed.data;
  let parentId: string | null = null;
  if (parentName) {
    const parent = await database.prepare('SELECT id, parent_id FROM product_categories WHERE name = ? LIMIT 1').bind(parentName).first<{ id: string; parent_id: string | null }>();
    if (!parent) throw new ApiError(400, `"${parentName}" 대분류를 찾을 수 없습니다.`, 'category_parent_not_found');
    if (parent.parent_id) throw new ApiError(400, '카테고리는 2단계까지만 만들 수 있습니다.', 'category_depth_exceeded');
    parentId = parent.id;
  }

  const id = randomUUID();
  const createdAt = new Date().toISOString();
  try {
    await database.batch([
      database.prepare('INSERT INTO product_categories (id, name, sort_order, is_active, created_at, parent_id) VALUES (?, ?, ?, 1, ?, ?)')
        .bind(id, name, sortOrder ?? 100, createdAt, parentId),
      database.prepare('INSERT INTO admin_audit_logs (id, actor_user_id, action, entity_type, entity_id, after_data, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
        .bind(randomUUID(), userId, 'category_created', 'product_category', id, JSON.stringify({ name, parentName: parentName ?? null, sortOrder: sortOrder ?? 100, requestId }), createdAt),
    ]);
  } catch (error) {
    const detail = error instanceof Error ? error.message : '';
    if (/unique|constraint/i.test(detail)) throw new ApiError(409, `"${name}" 카테고리는 이미 있습니다.`, 'category_exists');
    throw error;
  }
  return NextResponse.json({ message: `"${name}" 카테고리를 추가했습니다.`, requestId });
});

const patchCloudflare = withCloudflareAdmin('admin.categories.sort_order_update.cloudflare', async ({ requestId, database, userId }, request) => {
  const parsed = categorySortOrderUpdateSchema.safeParse(await readJson(request));
  if (!parsed.success) throw new ApiError(400, '카테고리 정렬 정보가 올바르지 않습니다.', 'validation_failed', parsed.error.flatten());
  const { name, sortOrder } = parsed.data;
  const before = await database.prepare('SELECT name, sort_order, parent_id FROM product_categories WHERE name = ? LIMIT 1').bind(name).first<{ name: string; sort_order: number; parent_id: string | null }>();
  if (!before) throw new ApiError(404, '카테고리를 찾을 수 없습니다.', 'category_not_found');
  const createdAt = new Date().toISOString();
  await database.batch([
    database.prepare('UPDATE product_categories SET sort_order = ? WHERE name = ?').bind(sortOrder, name),
    database.prepare('INSERT INTO admin_audit_logs (id, actor_user_id, action, entity_type, entity_id, before_data, after_data, created_at) VALUES (?, ?, ?, ?, (SELECT id FROM product_categories WHERE name = ?), ?, ?, ?)')
      .bind(randomUUID(), userId, 'category_sort_order_updated', 'product_category', name, JSON.stringify({ name, sortOrder: before.sort_order, parentId: before.parent_id, requestId }), JSON.stringify({ name, sortOrder }), createdAt),
  ]);
  return NextResponse.json({ message: `"${name}" 카테고리 순서를 저장했습니다.`, requestId });
});

const deleteCloudflare = withCloudflareAdmin('admin.categories.delete.cloudflare', async ({ requestId, database, userId }, request) => {
  const body = (await readJson(request)) as { name?: unknown };
  const name = typeof body.name === 'string' ? body.name.trim() : '';
  if (!name) throw new ApiError(400, '삭제할 카테고리 이름이 없습니다.', 'category_name_required');
  const current = await database.prepare('SELECT id FROM product_categories WHERE name = ? LIMIT 1').bind(name).first<{ id: string }>();
  if (!current) throw new ApiError(404, '카테고리를 찾을 수 없습니다.', 'category_not_found');
  const child = await database.prepare('SELECT COUNT(*) AS count FROM product_categories WHERE parent_id = ?').bind(current.id).first<{ count: number }>();
  if ((child?.count ?? 0) > 0) throw new ApiError(409, `"${name}" 아래에 소분류 ${child?.count}개가 있습니다. 소분류를 먼저 삭제해 주세요.`, 'category_has_children');
  const products = await database.prepare('SELECT COUNT(*) AS count FROM products WHERE category = ?').bind(name).first<{ count: number }>();
  if ((products?.count ?? 0) > 0) throw new ApiError(409, `"${name}" 카테고리에 상품 ${products?.count}개가 있습니다. 상품의 카테고리를 먼저 바꿔 주세요.`, 'category_in_use');
  const createdAt = new Date().toISOString();
  await database.batch([
    database.prepare('DELETE FROM product_categories WHERE id = ?').bind(current.id),
    database.prepare('INSERT INTO admin_audit_logs (id, actor_user_id, action, entity_type, entity_id, before_data, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .bind(randomUUID(), userId, 'category_deleted', 'product_category', current.id, JSON.stringify({ name, requestId }), createdAt),
  ]);
  return NextResponse.json({ message: `"${name}" 카테고리를 삭제했습니다.`, requestId });
});

const useCloudflare = process.env.DEALKEY_ADMIN_CLOUDFLARE === '1';
export const POST = useCloudflare ? postCloudflare : postSupabase;
export const PATCH = useCloudflare ? patchCloudflare : patchSupabase;
export const DELETE = useCloudflare ? deleteCloudflare : deleteSupabase;
