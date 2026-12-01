import 'server-only';

import { hasSupabaseEnv } from '@closed-commerce/db';
import { createServerAppClient, getRequestUser } from '@/lib/supabase-server';
import type { SavedShippingAddress } from '@/lib/shipping-addresses';
import { getAddressRuntimeBindings } from '@/lib/cloudflare/runtime-bindings';

type CloudflareAddressRow = {
  id: string; label: string | null; recipient_name: string | null; phone: string | null;
  postal_code: string | null; address_line1: string | null; address_line2: string | null;
  delivery_message: string | null; is_default: number | boolean | null; jibun_address: string | null;
  building_name: string | null; sido: string | null; sigungu: string | null;
  eupmyeondong: string | null; adm_cd: string | null; road_name_code: string | null;
  building_management_no: string | null;
};

export async function loadSavedAddresses(): Promise<SavedShippingAddress[]> {
  if (process.env.DEALKEY_PUBLIC_CATALOG === '1') {
    const user = await getRequestUser();
    if (!user) return [];
    const { commerceDatabase } = getAddressRuntimeBindings();
    const { results } = await commerceDatabase.prepare(`
      SELECT id, label, recipient_name, phone, postal_code, address_line1, address_line2,
        delivery_message, is_default, jibun_address, building_name, sido, sigungu,
        eupmyeondong, adm_cd, road_name_code, building_management_no
      FROM addresses WHERE user_id = ?
      ORDER BY is_default DESC, updated_at DESC
    `).bind(user.id).all<CloudflareAddressRow>();
    return results.map((row) => ({
      id: row.id, label: row.label ?? '',
      recipientName: row.recipient_name ?? '', phone: row.phone ?? '',
      postalCode: row.postal_code ?? '', addressLine1: row.address_line1 ?? '',
      addressLine2: row.address_line2 ?? '', deliveryMessage: row.delivery_message ?? '',
      isDefault: row.is_default === 1 || row.is_default === true,
      jibunAddress: row.jibun_address ?? '', buildingName: row.building_name ?? '',
      sido: row.sido ?? '', sigungu: row.sigungu ?? '',
      eupmyeondong: row.eupmyeondong ?? '', admCd: row.adm_cd ?? '',
      roadNameCode: row.road_name_code ?? '',
      buildingManagementNo: row.building_management_no ?? '',
    }));
  }
  if (!hasSupabaseEnv()) return [];
  const user = await getRequestUser();
  if (!user) return [];

  const client = await createServerAppClient();
  const { data, error } = await client
    .from('addresses')
    .select('*')
    .eq('user_id', user.id)
    .order('is_default', { ascending: false })
    .order('updated_at', { ascending: false });

  if (error || !data) return [];
  return data.map((row) => ({
    id: row.id,
    label: row.label,
    recipientName: row.recipient_name,
    phone: row.phone,
    postalCode: row.postal_code,
    addressLine1: row.address_line1,
    addressLine2: row.address_line2 ?? '',
    deliveryMessage: row.delivery_message ?? '',
    isDefault: row.is_default,
    jibunAddress: row.jibun_address ?? '',
    buildingName: row.building_name ?? '',
    sido: row.sido ?? '',
    sigungu: row.sigungu ?? '',
    eupmyeondong: row.eupmyeondong ?? '',
    admCd: row.adm_cd ?? '',
    roadNameCode: row.road_name_code ?? '',
    buildingManagementNo: row.building_management_no ?? '',
  }));
}
