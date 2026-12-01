'use server';

import { revalidatePath } from 'next/cache';
import {
  savedAddressSchema,
  type SavedAddressInput,
} from '@closed-commerce/validation';
import { createServerAppClient, getRequestUser } from '@/lib/supabase-server';
import { getAddressRuntimeBindings } from '@/lib/cloudflare/runtime-bindings';

export type AddressActionResult =
  | { ok: true; addressId?: string }
  | { ok: false; error: string };

async function authenticatedClient() {
  const client = await createServerAppClient();
  const { data, error } = await client.auth.getUser();
  if (error || !data.user) return null;
  return { client, userId: data.user.id };
}

async function cloudflareAddressUser() {
  const user = await getRequestUser();
  if (!user) return null;
  const bindings = getAddressRuntimeBindings();
  if (!bindings.authSecret) return null;
  return { userId: user.id, database: bindings.commerceDatabase };
}

async function saveCloudflareAddress(value: SavedAddressInput): Promise<AddressActionResult> {
  const auth = await cloudflareAddressUser();
  if (!auth) return { ok: false, error: '로그인 후 배송지를 저장해 주세요.' };
  const row = {
    id: crypto.randomUUID(), userId: auth.userId,
    label: value.label, recipientName: value.recipientName, phone: value.phone,
    postalCode: value.postalCode, addressLine1: value.addressLine1,
    addressLine2: value.addressLine2 || null, deliveryMessage: value.deliveryMessage || null,
    jibunAddress: value.jibunAddress || null, buildingName: value.buildingName || null,
    sido: value.sido || null, sigungu: value.sigungu || null,
    eupmyeondong: value.eupmyeondong || null, admCd: value.admCd || null,
    roadNameCode: value.roadNameCode || null, buildingManagementNo: value.buildingManagementNo || null,
  };
  const db = auth.database;
  const duplicate = await db.prepare(`
    SELECT id FROM addresses WHERE user_id = ? AND recipient_name = ? AND phone = ?
      AND postal_code = ? AND address_line1 = ? AND address_line2 IS ? LIMIT 1
  `).bind(row.userId, row.recipientName, row.phone, row.postalCode, row.addressLine1, row.addressLine2)
    .first<{ id: string }>();
  const hasDefault = await db.prepare('SELECT id FROM addresses WHERE user_id = ? AND is_default = 1 LIMIT 1')
    .bind(row.userId).first<{ id: string }>();
  const makeDefault = Boolean(value.isDefault || !hasDefault);
  const now = new Date().toISOString();
  const statements = [];
  if (makeDefault) statements.push(db.prepare('UPDATE addresses SET is_default = 0 WHERE user_id = ?').bind(row.userId));
  if (duplicate) {
    statements.push(db.prepare(`UPDATE addresses SET label = ?, recipient_name = ?, phone = ?, postal_code = ?,
      address_line1 = ?, address_line2 = ?, delivery_message = ?, is_default = ?, jibun_address = ?,
      building_name = ?, sido = ?, sigungu = ?, eupmyeondong = ?, adm_cd = ?, road_name_code = ?,
      building_management_no = ?, updated_at = ? WHERE id = ? AND user_id = ?`).bind(
      row.label, row.recipientName, row.phone, row.postalCode, row.addressLine1, row.addressLine2,
      row.deliveryMessage, makeDefault || hasDefault?.id === duplicate.id ? 1 : 0, row.jibunAddress, row.buildingName, row.sido,
      row.sigungu, row.eupmyeondong, row.admCd, row.roadNameCode, row.buildingManagementNo,
      now, duplicate.id, row.userId,
    ));
  } else {
    statements.push(db.prepare(`INSERT INTO addresses (
      id, user_id, label, recipient_name, phone, postal_code, address_line1, address_line2,
      delivery_message, is_default, created_at, jibun_address, building_name, sido, sigungu,
      eupmyeondong, adm_cd, road_name_code, building_management_no, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).bind(
      row.id, row.userId, row.label, row.recipientName, row.phone, row.postalCode, row.addressLine1,
      row.addressLine2, row.deliveryMessage, makeDefault ? 1 : 0, now, row.jibunAddress, row.buildingName,
      row.sido, row.sigungu, row.eupmyeondong, row.admCd, row.roadNameCode, row.buildingManagementNo, now,
    ));
  }
  const results = await db.batch(statements);
  if (results.some((result) => !result.success)) return { ok: false, error: '배송지를 저장하지 못했습니다.' };
  refreshAddressPages();
  return { ok: true, addressId: duplicate?.id ?? row.id };
}

function refreshAddressPages() {
  revalidatePath('/account/addresses');
  revalidatePath('/checkout');
}

export async function saveShippingAddress(
  input: SavedAddressInput,
): Promise<AddressActionResult> {
  const parsed = savedAddressSchema.safeParse(input);
  if (!parsed.success)
    return { ok: false, error: '배송지 입력값을 확인해 주세요.' };

  if (process.env.DEALKEY_PUBLIC_CATALOG === '1') {
    try { return await saveCloudflareAddress(parsed.data); }
    catch { return { ok: false, error: '배송지를 저장하지 못했습니다.' }; }
  }

  const auth = await authenticatedClient();
  if (!auth) return { ok: false, error: '로그인 후 배송지를 저장해 주세요.' };

  const value = parsed.data;
  const addressValues = {
    label: value.label,
    recipient_name: value.recipientName,
    phone: value.phone,
    postal_code: value.postalCode,
    address_line1: value.addressLine1,
    address_line2: value.addressLine2,
    delivery_message: value.deliveryMessage || null,
    jibun_address: value.jibunAddress || null,
    building_name: value.buildingName || null,
    sido: value.sido || null,
    sigungu: value.sigungu || null,
    eupmyeondong: value.eupmyeondong || null,
    adm_cd: value.admCd || null,
    road_name_code: value.roadNameCode || null,
    building_management_no: value.buildingManagementNo || null,
  };
  const row = {
    ...addressValues,
    user_id: auth.userId,
    is_default: value.isDefault ?? false,
  };

  // A checkout can be retried after the payment window is closed. Reuse an exact
  // address instead of adding the same address on every retry.
  let duplicateQuery = auth.client
    .from('addresses')
    .select('id')
    .eq('user_id', auth.userId)
    .eq('recipient_name', value.recipientName)
    .eq('phone', value.phone)
    .eq('postal_code', value.postalCode)
    .eq('address_line1', value.addressLine1)
    .limit(1);
  duplicateQuery = value.addressLine2
    ? duplicateQuery.eq('address_line2', value.addressLine2)
    : duplicateQuery.is('address_line2', null);
  const { data: duplicate } = await duplicateQuery.maybeSingle();

  if (duplicate) {
    const update = value.isDefault
      ? { ...addressValues, is_default: true }
      : addressValues;
    const { error } = await auth.client
      .from('addresses')
      .update(update)
      .eq('id', duplicate.id)
      .eq('user_id', auth.userId);
    if (error) return { ok: false, error: '배송지를 업데이트하지 못했습니다.' };
    refreshAddressPages();
    return { ok: true, addressId: duplicate.id };
  }

  const { data, error } = await auth.client
    .from('addresses')
    .insert(row)
    .select('id')
    .single();
  if (error || !data)
    return { ok: false, error: '배송지를 저장하지 못했습니다.' };
  refreshAddressPages();
  return { ok: true, addressId: data.id };
}

export async function setDefaultShippingAddress(
  addressId: string,
): Promise<AddressActionResult> {
  if (!/^[0-9a-f-]{36}$/i.test(addressId))
    return { ok: false, error: '배송지를 확인해 주세요.' };
  if (process.env.DEALKEY_PUBLIC_CATALOG === '1') {
    const auth = await cloudflareAddressUser();
    if (!auth) return { ok: false, error: '로그인이 필요합니다.' };
    const owned = await auth.database.prepare('SELECT id FROM addresses WHERE id = ? AND user_id = ? LIMIT 1')
      .bind(addressId, auth.userId).first<{ id: string }>();
    if (!owned) return { ok: false, error: '기본 배송지를 변경하지 못했습니다.' };
    const results = await auth.database.batch([
      auth.database.prepare('UPDATE addresses SET is_default = 0 WHERE user_id = ?').bind(auth.userId),
      auth.database.prepare('UPDATE addresses SET is_default = 1, updated_at = ? WHERE id = ? AND user_id = ?')
        .bind(new Date().toISOString(), addressId, auth.userId),
    ]);
    if (results.some((result) => !result.success)) return { ok: false, error: '기본 배송지를 변경하지 못했습니다.' };
    refreshAddressPages();
    return { ok: true, addressId };
  }
  const auth = await authenticatedClient();
  if (!auth) return { ok: false, error: '로그인이 필요합니다.' };

  const { data, error } = await auth.client
    .from('addresses')
    .update({ is_default: true })
    .eq('id', addressId)
    .eq('user_id', auth.userId)
    .select('id')
    .maybeSingle();
  if (error || !data)
    return { ok: false, error: '기본 배송지를 변경하지 못했습니다.' };
  refreshAddressPages();
  return { ok: true, addressId: data.id };
}

export async function deleteShippingAddress(
  addressId: string,
): Promise<AddressActionResult> {
  if (!/^[0-9a-f-]{36}$/i.test(addressId))
    return { ok: false, error: '배송지를 확인해 주세요.' };
  if (process.env.DEALKEY_PUBLIC_CATALOG === '1') {
    const auth = await cloudflareAddressUser();
    if (!auth) return { ok: false, error: '로그인이 필요합니다.' };
    const result = await auth.database.prepare('DELETE FROM addresses WHERE id = ? AND user_id = ?')
      .bind(addressId, auth.userId).run();
    if (!result.success || !result.meta?.changes) return { ok: false, error: '배송지를 삭제하지 못했습니다.' };
    refreshAddressPages();
    return { ok: true };
  }
  const auth = await authenticatedClient();
  if (!auth) return { ok: false, error: '로그인이 필요합니다.' };

  const { data, error } = await auth.client
    .from('addresses')
    .delete()
    .eq('id', addressId)
    .eq('user_id', auth.userId)
    .select('id')
    .maybeSingle();
  if (error || !data)
    return { ok: false, error: '배송지를 삭제하지 못했습니다.' };
  refreshAddressPages();
  return { ok: true };
}
