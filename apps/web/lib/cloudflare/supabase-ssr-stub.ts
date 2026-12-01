/** Cloudflare Worker builds fail closed if a Supabase SSR client is reached. */
export function createServerClient(): never {
  throw new Error('Supabase SSR is disabled in the Cloudflare runtime.');
}
