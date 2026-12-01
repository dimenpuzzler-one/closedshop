import { cache } from 'react';
import { headers } from 'next/headers';
import type * as SupabaseServer from '@/lib/supabase-server';
import { createDealKeyAuth } from '@/lib/cloudflare/dealkey-auth';
import { getAuthRuntimeBindings } from '@/lib/cloudflare/runtime-bindings';

export const createServerAppClient: typeof SupabaseServer.createServerAppClient = () => {
  throw new Error('Supabase server access is disabled in the Cloudflare runtime.');
};

export const getRequestUser = cache(async (): Promise<{ id: string } | null> => {
  try {
    const bindings = getAuthRuntimeBindings();
    if (!bindings.authSecret) return null;
    const session = await createDealKeyAuth({
      database: bindings.database,
      baseURL: bindings.baseURL,
      secret: bindings.authSecret,
    }).api.getSession({ headers: await headers() });
    return session?.user ? { id: session.user.id } : null;
  } catch {
    return null;
  }
});
