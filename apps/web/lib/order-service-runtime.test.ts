import { describe, expect, it } from 'vitest';
import { selectOrderBackend } from './order-service-runtime';

describe('selectOrderBackend', () => {
  const supabase = { name: 'supabase' };
  const cloudflare = { name: 'cloudflare-d1' };

  it('routes the Cloudflare feature flag to the D1 order and callback service', () => {
    expect(selectOrderBackend('1', cloudflare, supabase)).toBe(cloudflare);
  });

  it.each([undefined, '', '0', 'true'])('keeps %s on the existing Supabase service', (flag) => {
    expect(selectOrderBackend(flag, cloudflare, supabase)).toBe(supabase);
  });
});
