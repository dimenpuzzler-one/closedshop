import 'server-only';

import { DEMO_REFERRAL_CODES } from '@closed-commerce/commerce';
import {
  createServiceRoleSupabaseClient,
  hasServiceRoleEnv,
  hasSupabaseEnv,
} from '@closed-commerce/db';
import { createServerAppClient, getRequestUser } from '@/lib/supabase-server';
import { getCommerceDatabase } from '@/lib/cloudflare/runtime-bindings';

export type AccountDataSource =
  | 'supabase'
  | 'cloudflare'
  | 'demo'
  | 'unavailable'
  | 'unauthenticated';

export interface MemberOrderItemSummary {
  productName: string;
  quantity: number;
}

export interface MemberOrderSummary {
  id: string;
  orderNumber: string;
  status: string;
  paidAmount: number;
  createdAt: string;
  items: MemberOrderItemSummary[];
}

export interface MemberOrdersResult {
  orders: MemberOrderSummary[];
  totalCount: number;
}

export interface MemberReferralCode {
  id: string;
  code: string;
  label?: string;
  status: string;
  memberCount: number;
}

export interface MemberReferral {
  id: string;
  displayName: string;
  referralCode: string;
  referralLabel?: string;
  source: 'link' | 'manual' | 'admin';
  utmSource?: string;
  utmMedium?: string;
  utmCampaign?: string;
  joinedAt: string;
}

export interface MemberCommissionSummary {
  pending: number;
  approved: number;
  payable: number;
  paid: number;
}

export interface MyPageData {
  source: AccountDataSource;
  profile: { displayName: string; email: string };
  orders: MemberOrdersResult;
  addressCount: number;
  defaultAddressLabel?: string;
  referralCodes: MemberReferralCode[];
  referrals: MemberReferral[];
  commissions: MemberCommissionSummary;
  referralNotice?: string;
}

const EMPTY_ORDERS: MemberOrdersResult = { orders: [], totalCount: 0 };
const EMPTY_COMMISSIONS: MemberCommissionSummary = {
  pending: 0,
  approved: 0,
  payable: 0,
  paid: 0,
};

const DEMO_ACCOUNT_DATA: MyPageData = {
  source: 'demo',
  profile: { displayName: '테스트 회원', email: 'tester@dealkey.co.kr' },
  orders: {
    totalCount: 1,
    orders: [
      {
        id: 'demo-order-1',
        orderNumber: 'DK20260901DEMO',
        status: 'delivered',
        paidAmount: 104000,
        createdAt: '2026-08-19T00:00:00.000Z',
        items: [{ productName: '한우 육포 선물세트 420g', quantity: 2 }],
      },
    ],
  },
  addressCount: 1,
  defaultAddressLabel: '우리집',
  referralCodes: [
    {
      id: DEMO_REFERRAL_CODES[0]?.id ?? 'demo-referral',
      code: DEMO_REFERRAL_CODES[0]?.code ?? 'KGY001',
      label: '데모 추천 코드',
      status: 'active',
      memberCount: 2,
    },
  ],
  referrals: [
    {
      id: 'demo-referral-member-1',
      displayName: '박*진',
      referralCode: DEMO_REFERRAL_CODES[0]?.code ?? 'KGY001',
      referralLabel: '데모 추천 코드',
      source: 'link',
      utmSource: 'demo',
      joinedAt: '2026-08-18T00:00:00.000Z',
    },
  ],
  commissions: { pending: 12000, approved: 0, payable: 0, paid: 0 },
};

/** 주문 조회 화면 제목에 사용할 현재 회원 이름. */
export async function loadMemberDisplayName(): Promise<string | null> {
  if (process.env.DEALKEY_PUBLIC_CATALOG === '1') {
    const user = await getRequestUser();
    if (!user) return null;
    const profile = await getCommerceDatabase().prepare('SELECT display_name FROM profiles WHERE id = ? LIMIT 1')
      .bind(user.id).first<{ display_name: string | null }>();
    return profile?.display_name ?? '회원';
  }
  if (!hasSupabaseEnv()) return DEMO_ACCOUNT_DATA.profile.displayName;
  const user = await getRequestUser();
  if (!user) return null;
  const client = await createServerAppClient();
  const { data: profile } = await client.from('profiles').select('display_name').eq('id', user.id).maybeSingle();
  return profile?.display_name ?? '회원';
}

/**
 * 로그인한 회원의 주문을 공통으로 읽는다. 주문 페이지와 마이페이지가
 * 서로 다른 조회·정렬 규칙을 갖지 않도록 한 곳에서 snapshot을 만든다.
 */
export async function loadMemberOrders(limit?: number): Promise<MemberOrdersResult | null> {
  if (process.env.DEALKEY_PUBLIC_CATALOG === '1') {
    const user = await getRequestUser();
    if (!user) return EMPTY_ORDERS;
    const db = getCommerceDatabase();
    const { results: rows } = await db.prepare(`SELECT id, order_number, status, paid_amount, paid_at, created_at
      FROM orders WHERE buyer_user_id = ? ORDER BY created_at DESC`).bind(user.id)
      .all<{ id: string; order_number: string; status: string; paid_amount: number | null; paid_at: string | null; created_at: string }>();
    const customerOrders = rows.filter((order) => {
      if (order.status === 'pending' || order.status === 'payment_pending') return false;
      if (order.status === 'cancelled' && !order.paid_at) return false;
      return true;
    });
    const visibleOrders = limit !== undefined ? customerOrders.slice(0, limit) : customerOrders;
    const ids = visibleOrders.map((order) => order.id);
    const items = ids.length
      ? (await db.prepare(`SELECT order_id, product_name_snapshot, quantity FROM order_items
          WHERE order_id IN (${ids.map(() => '?').join(', ')}) ORDER BY rowid`)
          .bind(...ids).all<{ order_id: string; product_name_snapshot: string | null; quantity: number | null }>()).results
      : [];
    const itemsByOrder = new Map<string, MemberOrderItemSummary[]>();
    for (const item of items) {
      const current = itemsByOrder.get(item.order_id) ?? [];
      current.push({ productName: item.product_name_snapshot ?? '상품 정보 없음', quantity: item.quantity ?? 0 });
      itemsByOrder.set(item.order_id, current);
    }
    return {
      totalCount: customerOrders.length,
      orders: visibleOrders.map((order) => ({
        id: order.id,
        orderNumber: order.order_number,
        status: order.status,
        paidAmount: order.paid_amount ?? 0,
        createdAt: order.created_at,
        items: itemsByOrder.get(order.id) ?? [],
      })),
    };
  }
  if (!hasSupabaseEnv()) return null;
  const user = await getRequestUser();
  if (!user) return EMPTY_ORDERS;

  const client = await createServerAppClient();
  const query = client
    .from('orders')
    .select('id, order_number, status, paid_amount, paid_at, created_at')
    .eq('buyer_user_id', user.id)
    .order('created_at', { ascending: false });

  const { data: orders, error } = await query;
  if (error || !orders) return EMPTY_ORDERS;

  // 결제창을 열었다가 취소·실패한 payment_pending 주문은 내부 재고 예약 기록이다.
  // DB에는 감사·재고 정합성을 위해 보존하되, 고객 주문 내역에는 실제 주문만 노출한다.
  // 결제 후 관리자가 취소한 주문은 paid_at이 있으므로 정상적인 취소/환불 이력으로 남긴다.
  const customerOrders = orders.filter((order) => {
    if (order.status === 'pending' || order.status === 'payment_pending') return false;
    if (order.status === 'cancelled' && !order.paid_at) return false;
    return true;
  });
  const visibleOrders = limit !== undefined ? customerOrders.slice(0, limit) : customerOrders;

  const orderIds = visibleOrders.map((order) => order.id);
  const { data: items } = orderIds.length
    ? await client
        .from('order_items')
        .select('order_id, product_name_snapshot, quantity')
        .in('order_id', orderIds)
    : { data: [] };
  const itemsByOrder = new Map<string, MemberOrderItemSummary[]>();
  (items ?? []).forEach((item) => {
    const current = itemsByOrder.get(item.order_id) ?? [];
    current.push({ productName: item.product_name_snapshot, quantity: item.quantity });
    itemsByOrder.set(item.order_id, current);
  });

  return {
    totalCount: customerOrders.length,
    orders: visibleOrders.map((order) => ({
      id: order.id,
      orderNumber: order.order_number,
      status: order.status,
      paidAmount: order.paid_amount,
      createdAt: order.created_at,
      items: itemsByOrder.get(order.id) ?? [],
    })),
  };
}

function summarizeCommissions(
  rows: { commission_amount: number; status: string }[] | null,
): MemberCommissionSummary {
  const summary = { ...EMPTY_COMMISSIONS };
  (rows ?? []).forEach((row) => {
    if (row.status === 'pending') summary.pending += row.commission_amount;
    if (row.status === 'approved') summary.approved += row.commission_amount;
    if (row.status === 'payable') summary.payable += row.commission_amount;
    if (row.status === 'paid') summary.paid += row.commission_amount;
  });
  return summary;
}

/** 회원 본인에게 보여줄 계정 요약. 추천 유입 회원 이름은 service role로 읽되, 본인 관계로만 제한한다. */
export async function loadMyPageData(): Promise<MyPageData> {
  if (process.env.DEALKEY_PUBLIC_CATALOG === '1') return loadCloudflareMyPageData();
  if (!hasSupabaseEnv()) return DEMO_ACCOUNT_DATA;

  const sessionClient = await createServerAppClient();
  const { data: auth, error: authError } = await sessionClient.auth.getUser();
  if (authError || !auth.user) {
    return {
      source: 'unauthenticated',
      profile: { displayName: '', email: '' },
      orders: EMPTY_ORDERS,
      addressCount: 0,
      referralCodes: [],
      referrals: [],
      commissions: EMPTY_COMMISSIONS,
    };
  }

  const userId = auth.user.id;
  // service role은 로그인 확인 후, 본인에게 귀속된 id만 조회하는 서버 코드에서만 쓴다.
  const readClient = hasServiceRoleEnv()
    ? createServiceRoleSupabaseClient()
    : sessionClient;
  const [
    { data: profile },
    { data: codeRows },
    { data: relationshipRows },
    { data: addressRows },
    { data: commissionRows },
    orders,
  ] = await Promise.all([
    sessionClient.from('profiles').select('display_name').eq('id', userId).maybeSingle(),
    readClient
      .from('referral_codes')
      .select('id, code, label, status, campaign_id, created_at')
      .eq('owner_user_id', userId)
      .order('created_at', { ascending: false }),
    readClient
      .from('referral_relationships')
      .select('id, referred_user_id, referral_code_id, source, created_at')
      .eq('referrer_user_id', userId)
      .order('created_at', { ascending: false }),
    sessionClient
      .from('addresses')
      .select('id, label, is_default')
      .eq('user_id', userId)
      .order('is_default', { ascending: false })
      .order('updated_at', { ascending: false }),
    sessionClient
      .from('commissions')
      .select('commission_amount, status')
      .eq('beneficiary_user_id', userId),
    loadMemberOrders(5),
  ]);

  const codes = codeRows ?? [];
  const relationships = relationshipRows ?? [];
  const referredIds = [...new Set(relationships.map((row) => row.referred_user_id))];
  const [{ data: referredProfiles }, { data: attributionRows }] = await Promise.all([
    referredIds.length
      ? readClient.from('profiles').select('id, display_name').in('id', referredIds)
      : Promise.resolve({ data: [] }),
    referredIds.length
      ? readClient
          .from('analytics_events')
          .select('user_id, event_name, referral_code, utm_source, utm_medium, utm_campaign, occurred_at')
          .eq('referrer_user_id', userId)
          .in('event_name', ['signup', 'landing'])
          .order('occurred_at', { ascending: false })
      : Promise.resolve({ data: [] }),
  ]);

  const codeById = new Map(codes.map((code) => [code.id, code]));
  const codeMemberCounts = new Map<string, number>();
  relationships.forEach((row) => {
    codeMemberCounts.set(row.referral_code_id, (codeMemberCounts.get(row.referral_code_id) ?? 0) + 1);
  });
  const profileById = new Map((referredProfiles ?? []).map((row) => [row.id, row.display_name ?? '회원']));
  const attributionByUser = new Map<string, {
    utmSource?: string;
    utmMedium?: string;
    utmCampaign?: string;
  }>();
  (attributionRows ?? []).forEach((row) => {
    if (!row.user_id || attributionByUser.has(row.user_id)) return;
    attributionByUser.set(row.user_id, {
      utmSource: row.utm_source ?? undefined,
      utmMedium: row.utm_medium ?? undefined,
      utmCampaign: row.utm_campaign ?? undefined,
    });
  });

  return {
    source: 'supabase',
    profile: {
      displayName: profile?.display_name ?? '회원',
      email: auth.user.email ?? '',
    },
    orders: orders ?? EMPTY_ORDERS,
    addressCount: addressRows?.length ?? 0,
    defaultAddressLabel: addressRows?.find((row) => row.is_default)?.label,
    referralCodes: codes.map((code) => ({
      id: code.id,
      code: code.code,
      label: code.label ?? undefined,
      status: code.status,
      memberCount: codeMemberCounts.get(code.id) ?? 0,
    })),
    referrals: relationships.map((row) => {
      const code = codeById.get(row.referral_code_id);
      const attribution = attributionByUser.get(row.referred_user_id);
      return {
        id: row.id,
        displayName: profileById.get(row.referred_user_id) ?? '회원',
        referralCode: code?.code ?? '확인 불가',
        referralLabel: code?.label ?? undefined,
        source: row.source,
        ...attribution,
        joinedAt: row.created_at,
      };
    }),
    commissions: summarizeCommissions(commissionRows),
    referralNotice: hasServiceRoleEnv()
      ? undefined
      : '서버 권한 설정이 없어 추천 유입 회원의 이름과 분석 정보가 제한될 수 있습니다.',
  };
}

async function loadCloudflareMyPageData(): Promise<MyPageData> {
  const user = await getRequestUser();
  if (!user) {
    return {
      source: 'unauthenticated',
      profile: { displayName: '', email: '' },
      orders: EMPTY_ORDERS,
      addressCount: 0,
      referralCodes: [],
      referrals: [],
      commissions: EMPTY_COMMISSIONS,
    };
  }

  const db = getCommerceDatabase();
  const [profile, identity, codeRows, relationshipRows, addressRows, commissionRows, orders] = await Promise.all([
    db.prepare('SELECT display_name FROM profiles WHERE id = ? LIMIT 1').bind(user.id).first<{ display_name: string | null }>(),
    db.prepare('SELECT email FROM auth_users WHERE id = ? LIMIT 1').bind(user.id).first<{ email: string | null }>(),
    db.prepare(`SELECT id, code, label, status FROM referral_codes WHERE owner_user_id = ?
      ORDER BY created_at DESC`).bind(user.id)
      .all<{ id: string; code: string; label: string | null; status: string }>(),
    db.prepare(`SELECT rr.id, rr.referred_user_id, rr.referral_code_id, rr.source, rr.created_at,
        p.display_name, rc.code, rc.label
      FROM referral_relationships rr
      LEFT JOIN profiles p ON p.id = rr.referred_user_id
      LEFT JOIN referral_codes rc ON rc.id = rr.referral_code_id
      WHERE rr.referrer_user_id = ? ORDER BY rr.created_at DESC`).bind(user.id)
      .all<{ id: string; referred_user_id: string; referral_code_id: string; source: string; created_at: string;
        display_name: string | null; code: string | null; label: string | null }>(),
    db.prepare(`SELECT label, is_default FROM addresses WHERE user_id = ?
      ORDER BY is_default DESC, updated_at DESC`).bind(user.id)
      .all<{ label: string | null; is_default: number | boolean | null }>(),
    db.prepare('SELECT commission_amount, status FROM commissions WHERE beneficiary_user_id = ?')
      .bind(user.id).all<{ commission_amount: number | null; status: string }>(),
    loadMemberOrders(5),
  ]);

  const relationships = relationshipRows.results;
  const referredIds = [...new Set(relationships.map((row) => row.referred_user_id))];
  const attributionRows = referredIds.length
    ? (await db.prepare(`SELECT user_id, utm_source, utm_medium, utm_campaign FROM analytics_events
        WHERE referrer_user_id = ? AND event_name IN ('signup', 'landing')
          AND user_id IN (${referredIds.map(() => '?').join(', ')})
        ORDER BY occurred_at DESC`).bind(user.id, ...referredIds)
        .all<{ user_id: string | null; utm_source: string | null; utm_medium: string | null; utm_campaign: string | null }>()).results
    : [];
  const codes = codeRows.results;
  const codeById = new Map(codes.map((code) => [code.id, code]));
  const codeMemberCounts = new Map<string, number>();
  relationships.forEach((row) => codeMemberCounts.set(row.referral_code_id,
    (codeMemberCounts.get(row.referral_code_id) ?? 0) + 1));
  const attributionByUser = new Map<string, { utmSource?: string; utmMedium?: string; utmCampaign?: string }>();
  attributionRows.forEach((row) => {
    if (!row.user_id || attributionByUser.has(row.user_id)) return;
    attributionByUser.set(row.user_id, {
      utmSource: row.utm_source ?? undefined,
      utmMedium: row.utm_medium ?? undefined,
      utmCampaign: row.utm_campaign ?? undefined,
    });
  });
  const commissions = { ...EMPTY_COMMISSIONS };
  commissionRows.results.forEach((row) => {
    const amount = row.commission_amount ?? 0;
    if (row.status === 'pending') commissions.pending += amount;
    if (row.status === 'approved') commissions.approved += amount;
    if (row.status === 'payable') commissions.payable += amount;
    if (row.status === 'paid') commissions.paid += amount;
  });

  return {
    source: 'cloudflare',
    profile: { displayName: profile?.display_name ?? '회원', email: identity?.email ?? '' },
    orders: orders ?? EMPTY_ORDERS,
    addressCount: addressRows.results.length,
    defaultAddressLabel: addressRows.results.find((row) => row.is_default === 1 || row.is_default === true)?.label ?? undefined,
    referralCodes: codes.map((code) => ({
      id: code.id, code: code.code, label: code.label ?? undefined, status: code.status,
      memberCount: codeMemberCounts.get(code.id) ?? 0,
    })),
    referrals: relationships.map((row) => {
      const code = codeById.get(row.referral_code_id);
      return {
        id: row.id, displayName: row.display_name ?? '회원', referralCode: code?.code ?? '확인 불가',
        referralLabel: code?.label ?? undefined,
        source: row.source === 'manual' || row.source === 'admin' ? row.source : 'link',
        ...attributionByUser.get(row.referred_user_id),
        joinedAt: row.created_at,
      };
    }),
    commissions,
  };
}
