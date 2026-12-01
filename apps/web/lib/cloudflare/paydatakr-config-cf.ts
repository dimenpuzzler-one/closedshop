import { PayDataKrPaymentProvider, payDataKrHalbuInfo } from '@closed-commerce/payment';
import { getAuthRuntimeBindings } from '@/lib/cloudflare/runtime-bindings';

const DEFAULT_API_URL = 'https://api.paydatakr.com';

function baseUrl(value = getAuthRuntimeBindings().baseURL): string {
  try {
    const url = new URL(value);
    if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash) throw new Error('invalid URL');
    return url.origin;
  } catch {
    throw new Error('Cloudflare 결제 callback base URL은 HTTPS 절대 URL이어야 합니다.');
  }
}

export function payDataKrConfigured(): boolean {
  if (!process.env.PAYDATAKR_PUBLIC_KEY || !process.env.PAYDATAKR_PAY_KEY) return false;
  try {
    if (!process.env.PAYDATAKR_PUBLIC_KEY.trim().startsWith('pk_')) return false;
    baseUrl();
    payDataKrHalbuInfo(process.env.PAYDATAKR_HALBU_INFO);
    return true;
  } catch {
    return false;
  }
}

export function payDataKrReturnUrl(origin = baseUrl()): string {
  return `${baseUrl(origin)}/api/payments/paydatakr/return`;
}

export function payDataKrWebhookUrl(origin = baseUrl()): string {
  return `${baseUrl(origin)}/api/payments/paydatakr/webhook`;
}

export function getPayDataKrProvider(): PayDataKrPaymentProvider {
  const publicKey = process.env.PAYDATAKR_PUBLIC_KEY?.trim();
  const payKey = process.env.PAYDATAKR_PAY_KEY?.trim();
  if (!publicKey || !payKey) throw new Error('PAYDATAKR_PUBLIC_KEY / PAYDATAKR_PAY_KEY 환경변수가 설정되지 않았습니다.');
  return new PayDataKrPaymentProvider({
    publicKey,
    payKey,
    apiBaseUrl: process.env.PAYDATAKR_API_BASE_URL?.trim() || DEFAULT_API_URL,
    halbuInfo: payDataKrHalbuInfo(process.env.PAYDATAKR_HALBU_INFO),
  });
}
