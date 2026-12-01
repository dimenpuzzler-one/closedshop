import { createAdminAuth } from './admin-auth';
import { getAdminAuthBindings } from '@/lib/cloudflare/runtime-bindings';

export interface CloudflareAdminIdentity {
  userId: string;
  email: string;
  role: 'admin' | 'operator';
}

export async function getCloudflareAdminIdentity(headers: Headers): Promise<CloudflareAdminIdentity | null> {
  try {
    const bindings = getAdminAuthBindings();
    const result = await createAdminAuth({
      database: bindings.authDatabase,
      baseURL: bindings.baseURL,
      secret: bindings.authSecret,
    }).api.getSession({ headers });
    if (!result?.user || typeof result.user.id !== 'string' || typeof result.user.email !== 'string') return null;
    const profile = await bindings.commerceDatabase.prepare(
      'SELECT role FROM profiles WHERE id = ? LIMIT 1',
    ).bind(result.user.id).first<{ role: string | null }>();
    if (profile?.role !== 'admin' && profile?.role !== 'operator') return null;
    return { userId: result.user.id, email: result.user.email, role: profile.role };
  } catch {
    return null;
  }
}
