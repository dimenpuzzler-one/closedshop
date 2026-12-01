/** Select the storage backend while keeping Cloudflare and Vercel routes isolated. */
export function selectOrderBackend<T>(
  cloudflareFeatureFlag: string | undefined,
  cloudflare: T,
  supabase: T,
): T {
  return cloudflareFeatureFlag === '1' ? cloudflare : supabase;
}
