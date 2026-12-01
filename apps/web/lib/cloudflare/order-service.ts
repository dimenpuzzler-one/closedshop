import { randomBytes, randomUUID } from 'node:crypto';
import { getCommissionRule } from '@closed-commerce/config';
import {
  allocateDiscount,
  calculateCartTotalsFromLines,
  DEFAULT_SHIPPING_POLICY,
  type CatalogLine,
  type ShippingPolicy,
} from '@closed-commerce/commerce';
import {
  payDataKrAmount,
  payDataKrInstallmentOptions,
  verifyPayDataKrLookup,
  payDataKrResultCode,
  payDataKrResultMessage,
  PAYDATAKR_SUCCESS,
  normalizePayDataKrResult,
  type PayDataKrCheckoutParams,
} from '@closed-commerce/payment';
import { logServerError, logServerEvent } from '@closed-commerce/observability';
import { calculateTwoDepthCommissions } from '@closed-commerce/referral';
import type { CommissionSnapshot, PromotionCode, ReferralNode } from '@closed-commerce/types';
import type { CreateOrderInput } from '@closed-commerce/validation';
import type { D1Database } from '@/lib/cloudflare/d1-types';
import { getAuthRuntimeBindings, getCommerceDatabase } from '@/lib/cloudflare/runtime-bindings';
import { getPayDataKrProvider, payDataKrWebhookUrl, payDataKrReturnUrl } from '@/lib/paydatakr-config';

export class OrderServiceError extends Error {
  constructor(public readonly status: number, message: string) {
    super(message);
    this.name = 'OrderServiceError';
  }
}

export interface PreparedOrderResult {
  orderId: string;
  orderNumber: string;
  amount: number;
  checkoutUrl: string;
  checkoutParams: PayDataKrCheckoutParams;
  installmentOptions: string[];
}

function fail(status: number, message: string): never {
  throw new OrderServiceError(status, message);
}

function jsonArray(value: string | null | undefined): string[] {
  if (!value) return [];
  try {
    const parsed: unknown = JSON.parse(value);
    return Array.isArray(parsed) ? parsed.filter((item): item is string => typeof item === 'string') : [];
  } catch {
    return [];
  }
}

type ReferralRow = {
  id: string;
  code: string;
  owner_user_id: string;
  relationship_referrer_id: string;
};

async function loadReferral(db: D1Database, buyerUserId: string, requestedCode?: string) {
  const relation = await db.prepare(`
    SELECT rr.id, rr.referrer_user_id AS relationship_referrer_id,
      rc.id AS referral_code_id, rc.code, rc.owner_user_id, rc.status,
      rc.starts_at, rc.expires_at
    FROM referral_relationships rr
    JOIN referral_codes rc ON rc.id = rr.referral_code_id
    WHERE rr.referred_user_id = ? LIMIT 1
  `).bind(buyerUserId).first<ReferralRow & { referral_code_id: string; status: string; starts_at: string | null; expires_at: string | null }>();
  if (!relation || relation.status !== 'active') fail(403, '회원의 최초 Referral 귀속을 확인할 수 없습니다.');
  const now = Date.now();
  if ((relation.starts_at && Date.parse(relation.starts_at) > now) || (relation.expires_at && Date.parse(relation.expires_at) < now)) {
    fail(403, '최초 Referral Code가 더 이상 유효하지 않습니다.');
  }
  if (requestedCode && relation.code !== requestedCode.trim().toUpperCase()) {
    fail(400, '최초 가입 Referral Code와 다른 코드로 주문할 수 없습니다.');
  }
  if (relation.owner_user_id !== relation.relationship_referrer_id) fail(500, 'Referral 귀속 데이터가 일치하지 않습니다.');

  const parent = await db.prepare(`SELECT referrer_user_id FROM referral_relationships WHERE referred_user_id = ? LIMIT 1`)
    .bind(relation.relationship_referrer_id).first<{ referrer_user_id: string }>();
  const ids = [...new Set([relation.relationship_referrer_id, ...(parent ? [parent.referrer_user_id] : [])])];
  const placeholders = ids.map(() => '?').join(', ');
  const { results: profiles } = await db.prepare(`SELECT id, display_name FROM profiles WHERE id IN (${placeholders})`)
    .bind(...ids).all<{ id: string; display_name: string | null }>();
  const names = new Map(profiles.map((profile) => [profile.id, profile.display_name || profile.id]));
  const lookup = new Map<string, ReferralNode>();
  lookup.set(buyerUserId, { userId: relation.relationship_referrer_id, name: names.get(relation.relationship_referrer_id) ?? relation.relationship_referrer_id });
  if (parent) lookup.set(relation.relationship_referrer_id, { userId: parent.referrer_user_id, name: names.get(parent.referrer_user_id) ?? parent.referrer_user_id });
  return {
    referral: { id: relation.referral_code_id, code: relation.code, ownerUserId: relation.owner_user_id },
    lookup,
  };
}

type PromotionRow = {
  id: string; code: string; status: PromotionCode['status']; starts_at: string | null; expires_at: string | null;
  total_usage_limit: number | null; per_member_usage_limit: number | null; usage_count: number;
  product_ids: string; referral_code_ids: string; minimum_order_amount: number | null; minimum_quantity: number | null;
  discount_rate: number | null; discount_amount: number | null;
};

async function loadPromotion(db: D1Database, input: CreateOrderInput, buyerId: string, referralCodeId: string): Promise<PromotionCode | undefined> {
  if (!input.promotionCode) return undefined;
  const code = await db.prepare(`
    SELECT pc.id, pc.code, pc.status, pc.starts_at, pc.expires_at, pc.total_usage_limit,
      pc.per_member_usage_limit, pc.usage_count, pr.product_ids, pr.referral_code_ids,
      pr.minimum_order_amount, pr.minimum_quantity, pr.discount_rate, pr.discount_amount
    FROM promotion_codes pc JOIN promotion_rules pr ON pr.promotion_code_id = pc.id
    WHERE pc.code = ? AND pc.status = 'active' LIMIT 1
  `).bind(input.promotionCode.trim().toUpperCase()).first<PromotionRow>();
  if (!code) fail(400, '유효하지 않은 Promotion Code입니다.');
  const now = Date.now();
  if ((code.starts_at && Date.parse(code.starts_at) > now) || (code.expires_at && Date.parse(code.expires_at) < now)) fail(400, '현재 사용할 수 없는 Promotion Code입니다.');
  if (code.total_usage_limit !== null && code.usage_count >= code.total_usage_limit) fail(400, 'Promotion Code 사용 한도가 끝났습니다.');
  if (code.per_member_usage_limit !== null) {
    const redeemed = await db.prepare(`SELECT COUNT(*) AS count FROM promotion_redemptions WHERE promotion_code_id = ? AND user_id = ?`)
      .bind(code.id, buyerId).first<{ count: number }>();
    if ((redeemed?.count ?? 0) >= code.per_member_usage_limit) fail(400, '회원별 Promotion Code 사용 한도를 초과했습니다.');
  }
  const referralIds = jsonArray(code.referral_code_ids);
  if (referralIds.length > 0 && !referralIds.includes(referralCodeId)) fail(400, '이 Referral Code에는 적용할 수 없는 Promotion입니다.');
  return {
    id: code.id, code: code.code, status: code.status, startsAt: code.starts_at ?? undefined, expiresAt: code.expires_at ?? undefined,
    totalUsageLimit: code.total_usage_limit ?? undefined, perMemberUsageLimit: code.per_member_usage_limit ?? undefined, usageCount: code.usage_count,
    rule: {
      productIds: jsonArray(code.product_ids), referralCodeIds: referralIds,
      minimumOrderAmount: code.minimum_order_amount ?? undefined, minimumQuantity: code.minimum_quantity ?? undefined,
      discountRate: code.discount_rate ?? undefined, discountAmount: code.discount_amount ?? undefined,
    },
  };
}

type ProductRow = { id: string; name: string; status: string; visibility: string; shipping_fee: number; shipping_bundle_quantity: number };
type OptionRow = { id: string; product_id: string; name: string; value: string; price: number };

async function loadLines(db: D1Database, input: CreateOrderInput): Promise<CatalogLine[]> {
  const productIds = [...new Set(input.items.map((item) => item.productId))];
  const placeholders = productIds.map(() => '?').join(', ');
  const [{ results: products }, { results: options }, { results: inventories }] = await Promise.all([
    db.prepare(`SELECT id, name, status, visibility, shipping_fee, shipping_bundle_quantity FROM products WHERE id IN (${placeholders}) AND status = 'active' AND visibility != 'hidden'`).bind(...productIds).all<ProductRow>(),
    db.prepare(`SELECT id, product_id, name, value, price FROM product_options WHERE product_id IN (${placeholders})`).bind(...productIds).all<OptionRow>(),
    db.prepare(`SELECT product_id, quantity, reserved_quantity FROM inventory WHERE product_id IN (${placeholders})`).bind(...productIds).all<{ product_id: string; quantity: number; reserved_quantity: number }>(),
  ]);
  const productMap = new Map(products.map((product) => [product.id, product]));
  if (productMap.size !== productIds.length) fail(400, '판매 중인 상품이 아니거나 상품을 찾을 수 없습니다.');
  const optionMap = new Map(options.map((option) => [option.id, option]));
  const inventoryMap = new Map(inventories.map((row) => [row.product_id, row]));
  const requested = new Map<string, number>();
  const lines = input.items.map((item) => {
    const product = productMap.get(item.productId);
    if (!product) fail(400, '상품을 찾을 수 없습니다.');
    const productOptions = options.filter((option) => option.product_id === item.productId);
    const option = item.optionId ? optionMap.get(item.optionId) : productOptions[0];
    if (!option || option.product_id !== item.productId) fail(400, '상품 옵션이 올바르지 않습니다.');
    const inventory = inventoryMap.get(product.id);
    if (!inventory) fail(409, `${product.name} 재고 정보를 확인할 수 없습니다.`);
    requested.set(product.id, (requested.get(product.id) ?? 0) + item.quantity);
    return {
      productId: product.id, productName: product.name, optionId: option.id, optionName: `${option.name}: ${option.value}`,
      unitPrice: option.price, shippingFee: product.shipping_fee, shippingBundleQuantity: product.shipping_bundle_quantity, quantity: item.quantity,
    };
  });
  for (const [productId, quantity] of requested) {
    const inventory = inventoryMap.get(productId);
    if (!inventory || inventory.quantity - inventory.reserved_quantity < quantity) {
      const product = productMap.get(productId);
      fail(409, `${product?.name ?? '상품'} 재고가 부족합니다.`);
    }
  }
  return lines;
}

async function loadShippingPolicy(db: D1Database): Promise<ShippingPolicy> {
  const settings = await db.prepare(`SELECT shipping_fee_per_carton, shipping_carton_quantity, free_shipping_threshold FROM store_settings WHERE id = 1`)
    .first<{ shipping_fee_per_carton: number | null; shipping_carton_quantity: number | null; free_shipping_threshold: string | number | null }>();
  if (!settings) return DEFAULT_SHIPPING_POLICY;
  const threshold = settings.free_shipping_threshold === null ? undefined : Number(settings.free_shipping_threshold);
  return {
    feePerCarton: settings.shipping_fee_per_carton ?? DEFAULT_SHIPPING_POLICY.feePerCarton,
    cartonQuantity: settings.shipping_carton_quantity ?? DEFAULT_SHIPPING_POLICY.cartonQuantity,
    ...(threshold !== undefined && Number.isFinite(threshold) ? { freeShippingThreshold: threshold } : {}),
  };
}

export async function prepareOrder(input: CreateOrderInput, buyerUserId: string, requestId = 'no-request-id'): Promise<PreparedOrderResult> {
  const db = getCommerceDatabase();
  const expirationTime = new Date().toISOString();
  const expirationCutoff = new Date(Date.now() - 20 * 60 * 1000).toISOString();
  try {
    await db.prepare(`UPDATE orders SET status = 'cancelled', cancelled_at = ?, updated_at = ? WHERE status = 'payment_pending' AND julianday(created_at) < julianday(?)`)
      .bind(expirationTime, expirationTime, expirationCutoff).run();
  } catch (error) {
    // This cleanup is helpful but not required for starting a new order.
    logServerError('order.prepare', requestId, error, { stage: 'expire_stale', runtime: 'cloudflare-d1' });
  }
  const profile = await db.prepare(`SELECT role FROM profiles WHERE id = ? LIMIT 1`).bind(buyerUserId).first<{ role: string }>();
  const membership = await db.prepare(`SELECT rc.id, rc.code, rc.status FROM referral_relationships rr JOIN referral_codes rc ON rc.id = rr.referral_code_id WHERE rr.referred_user_id = ? LIMIT 1`)
    .bind(buyerUserId).first<{ id: string; code: string; status: string }>();
  if (profile?.role !== 'operator' && profile?.role !== 'admin' && (!membership || membership.status !== 'active')) {
    fail(403, '추천 코드로 가입한 회원만 주문할 수 있습니다.');
  }
  const { referral } = await loadReferral(db, buyerUserId, input.referralCode);
  const [lines, promotion, shippingPolicy] = await Promise.all([
    loadLines(db, input),
    loadPromotion(db, input, buyerUserId, referral.id),
    loadShippingPolicy(db),
  ]);
  const totals = calculateCartTotalsFromLines(lines, promotion, shippingPolicy);
  if (promotion && (promotion.rule.discountRate !== undefined || promotion.rule.discountAmount !== undefined) && totals.discountAmount === 0) fail(400, 'Promotion Code의 조건을 충족하지 않았습니다.');
  if (totals.paidAmount < 1000) fail(400, '결제 금액이 최소 결제 금액(1,000원)보다 적습니다.');

  const provider = getPayDataKrProvider();
  const orderId = randomUUID();
  const orderNumber = randomBytes(8).readBigUInt64BE().toString(36).toUpperCase().padStart(13, '0');
  const baseUrl = getAuthRuntimeBindings().baseURL.replace(/\/$/, '');
  const returnUrl = payDataKrReturnUrl();
  const checkoutParams = provider.buildCheckoutParams({
    amount: totals.paidAmount, trackId: orderNumber,
    productName: `${lines[0]?.productName ?? '주문 상품'}${lines.length > 1 ? ` 외 ${lines.length - 1}건` : ''}`,
    quantity: 1, unitPrice: totals.paidAmount,
    returnUrl, cancelReturnUrl: `${baseUrl}/api/payments/paydatakr/cancel`,
    webhookUrl: payDataKrWebhookUrl(),
    payerName: input.address.senderName || input.address.recipientName,
    payerTel: input.address.senderPhone || input.address.phone,
    popupType: 'popup',
  });

  const createdAt = new Date().toISOString();
  const discountShares = allocateDiscount(lines, totals.grossAmount, totals.discountAmount);
  const requested = new Map<string, number>();
  for (const line of lines) requested.set(line.productId, (requested.get(line.productId) ?? 0) + line.quantity);
  const statements = [db.prepare(`INSERT INTO orders (id, order_number, buyer_user_id, referrer_user_id, referral_code, promotion_code, status, gross_amount, discount_amount, shipping_amount, paid_amount, commissionable_amount, address_snapshot, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, 'payment_pending', ?, ?, ?, ?, ?, ?, ?, ?)`)
    .bind(orderId, orderNumber, buyerUserId, referral.ownerUserId, referral.code, promotion?.code ?? null, totals.grossAmount, totals.discountAmount, totals.shippingAmount, totals.paidAmount, totals.commissionableAmount, JSON.stringify(input.address), createdAt, createdAt)];
  for (const [productId, quantity] of requested) {
    // The inventory CHECK constraint makes insufficient stock abort this entire D1 batch.
    statements.push(db.prepare(`UPDATE inventory SET reserved_quantity = reserved_quantity + ?, updated_at = ? WHERE product_id = ?`)
      .bind(quantity, createdAt, productId));
  }
  lines.forEach((line, index) => {
    const subtotal = line.unitPrice * line.quantity;
    const discountShare = discountShares[index] ?? 0;
    statements.push(db.prepare(`INSERT INTO order_items (id, order_id, product_id, option_id, product_name_snapshot, option_name_snapshot, unit_price, quantity, subtotal, commissionable_amount) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .bind(randomUUID(), orderId, line.productId, line.optionId ?? null, line.productName, line.optionName ?? null, line.unitPrice, line.quantity, subtotal, Math.max(0, subtotal - discountShare)));
  });
  try {
    await db.batch(statements);
  } catch (error) {
    logServerError('order.prepare', requestId, error, { stage: 'd1_batch', orderId });
    fail(409, '주문 재고를 예약하지 못했습니다. 장바구니의 수량을 확인해 주세요.');
  }
  logServerEvent('order.prepare', requestId, { stage: 'ready', orderId, orderNumber, amount: totals.paidAmount, checkoutMethod: 'cert-form', runtime: 'cloudflare-d1' });
  return { orderId, orderNumber, amount: totals.paidAmount, checkoutUrl: provider.checkoutUrl, checkoutParams, installmentOptions: payDataKrInstallmentOptions(totals.paidAmount) };
}

export async function finalizePayDataKrOrder(input: { result: unknown; source: 'return' | 'webhook' }, requestId = 'no-request-id') {
  const db = getCommerceDatabase();
  const result = normalizePayDataKrResult(input.result);
  const orderNumber = typeof result.trackId === 'string' ? result.trackId.trim() : '';
  const transactionId = String(result.transactionId ?? '').trim();
  if (!orderNumber) fail(400, '가맹점 주문번호(trackId)가 없습니다.');
  if (payDataKrResultCode(result) !== PAYDATAKR_SUCCESS) fail(402, payDataKrResultMessage(result) || '결제가 승인되지 않았습니다.');
  if (!transactionId) fail(400, '결제 거래번호가 없어 주문을 확정하지 못했습니다.');

  const order = await db.prepare(`SELECT id, order_number, status, buyer_user_id, referral_code, promotion_code, gross_amount, discount_amount, shipping_amount, paid_amount, commissionable_amount, paid_at FROM orders WHERE order_number = ? LIMIT 1`)
    .bind(orderNumber).first<{ id: string; order_number: string; status: string; buyer_user_id: string; referral_code: string | null; promotion_code: string | null; gross_amount: number; discount_amount: number; shipping_amount: number; paid_amount: number; commissionable_amount: number; paid_at: string | null }>();
  if (!order) fail(404, '주문을 찾을 수 없습니다.');
  if (['paid', 'preparing', 'shipped', 'delivered'].includes(order.status)) {
    const payment = await db.prepare(`SELECT provider_payment_id, amount, paid_at FROM payments WHERE order_id = ? LIMIT 1`).bind(order.id)
      .first<{ provider_payment_id: string | null; amount: number; paid_at: string | null }>();
    return { orderId: order.id, orderNumber: order.order_number, payment: { paymentId: payment?.provider_payment_id ?? transactionId, orderId: order.id, amount: payment?.amount ?? order.paid_amount, status: 'paid' as const, paidAt: payment?.paid_at ?? order.paid_at ?? new Date().toISOString() }, totals: { grossAmount: order.gross_amount, discountAmount: order.discount_amount, shippingAmount: order.shipping_amount, paidAmount: order.paid_amount, commissionableAmount: order.commissionable_amount, quantity: 0 }, commissionPreview: [] };
  }
  if (order.status !== 'payment_pending') fail(409, '이미 취소되었거나 결제할 수 없는 주문입니다.');

  try {
    const lookup = await getPayDataKrProvider().lookup(transactionId);
    verifyPayDataKrLookup(lookup, { trackId: order.order_number, transactionId, amount: order.paid_amount });
  } catch (error) {
    logServerError('order.finalize', requestId, error, { stage: 'lookup', orderId: order.id, transactionId, source: input.source });
    fail(502, '결제 결과를 확인하지 못했습니다. 잠시 후 주문 내역을 확인해 주세요.');
  }
  const gatewayAmount = payDataKrAmount(result.amount);
  if (gatewayAmount !== order.paid_amount) fail(400, '결제 금액이 주문 금액과 일치하지 않아 결제를 중단했습니다.');
  const paidAt = new Date().toISOString();
  try {
    await db.batch([
      db.prepare(`INSERT INTO payments (id, order_id, provider, provider_payment_id, status, amount, created_at) VALUES (?, ?, 'paydatakr', ?, 'pending', ?, ?)`)
        .bind(randomUUID(), order.id, transactionId, order.paid_amount, paidAt),
      db.prepare(`UPDATE payments SET status = 'paid', amount = ?, paid_at = ?, raw_payload = ? WHERE order_id = ? AND status = 'pending'`)
        .bind(gatewayAmount, paidAt, JSON.stringify(input.result), order.id),
      db.prepare(`UPDATE orders SET status = 'paid', paid_at = ?, updated_at = ? WHERE id = ? AND status = 'payment_pending'`)
        .bind(paidAt, paidAt, order.id),
    ]);
  } catch (error) {
    logServerError('order.finalize', requestId, error, { stage: 'payment_batch', orderId: order.id, source: input.source });
    fail(409, '결제 결과를 처리 중입니다. 잠시 후 주문 내역을 확인해 주세요.');
  }

  const { referral, lookup: referralLookup } = await loadReferral(db, order.buyer_user_id, order.referral_code ?? undefined);
  const commissionResult = calculateTwoDepthCommissions({
    orderId: order.id, buyerUserId: order.buyer_user_id, commissionableAmount: order.commissionable_amount, createdAt: paidAt, rule: getCommissionRule(),
  }, { getReferrer: (userId) => referralLookup.get(userId) });
  if (commissionResult.commissions.length > 0) {
    try {
      await db.batch(commissionResult.commissions.map((commission) => db.prepare(`INSERT OR IGNORE INTO commissions (id, order_id, buyer_user_id, beneficiary_user_id, depth, commission_base, commission_rate, commission_amount, status, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
        .bind(commission.id, commission.orderId, commission.buyerUserId, commission.beneficiaryUserId, commission.depth, commission.commissionBase, commission.commissionRate, commission.commissionAmount, commission.status, paidAt)));
    } catch (error) { logServerError('order.finalize', requestId, error, { stage: 'commission_insert', orderId: order.id }); }
  }
  if (order.promotion_code) {
    try {
      const promotion = await db.prepare(`SELECT id FROM promotion_codes WHERE code = ? LIMIT 1`).bind(order.promotion_code).first<{ id: string }>();
      if (promotion) {
        const redemptionId = randomUUID();
        await db.batch([
          db.prepare(`INSERT INTO promotion_redemptions (id, promotion_code_id, user_id, order_id, discount_amount, redeemed_at) VALUES (?, ?, ?, ?, ?, ?)`)
            .bind(redemptionId, promotion.id, order.buyer_user_id, order.id, order.discount_amount, paidAt),
          db.prepare(`UPDATE promotion_codes SET usage_count = usage_count + 1 WHERE id = ? AND EXISTS (SELECT 1 FROM promotion_redemptions WHERE order_id = ? AND promotion_code_id = ?)`)
            .bind(promotion.id, order.id, promotion.id),
        ]);
      }
    } catch (error) { logServerError('order.finalize', requestId, error, { stage: 'promotion_redeem', orderId: order.id }); }
  }
  await db.prepare(`INSERT INTO analytics_events (id, user_id, event_name, referral_code, referrer_user_id, properties, occurred_at) VALUES (?, ?, 'order_paid', ?, ?, ?, ?)`)
    .bind(randomUUID(), order.buyer_user_id, order.referral_code, referral.ownerUserId, JSON.stringify({ order_id: order.id, amount: order.paid_amount, transaction_id: transactionId }), paidAt)
    .run().catch((error) => logServerError('order.finalize', requestId, error, { stage: 'analytics_insert', orderId: order.id }));
  logServerEvent('order.finalize', requestId, { stage: 'paid', source: input.source, orderId: order.id, orderNumber, transactionId, paidAmount: order.paid_amount, runtime: 'cloudflare-d1' });
  return {
    orderId: order.id, orderNumber,
    payment: { paymentId: transactionId, orderId: order.id, amount: gatewayAmount, status: 'paid' as const, paidAt },
    totals: { grossAmount: order.gross_amount, discountAmount: order.discount_amount, shippingAmount: order.shipping_amount, paidAmount: order.paid_amount, commissionableAmount: order.commissionable_amount, quantity: 0 },
    commissionPreview: commissionResult.commissions.map((commission) => ({ depth: commission.depth, beneficiaryName: commission.beneficiaryName, commissionAmount: commission.commissionAmount, status: commission.status })) as Pick<CommissionSnapshot, 'depth' | 'beneficiaryName' | 'commissionAmount' | 'status'>[],
  };
}
