interface Env {
  PRODUCT_IMAGES: R2Bucket;
}

const PREFIX = '/product-images/';

function response(status: number, message: string): Response {
  return new Response(message, {
    status,
    headers: {
      'Cache-Control': 'no-store',
      'Content-Type': 'text/plain; charset=utf-8',
      'X-Content-Type-Options': 'nosniff',
    },
  });
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    if (request.method !== 'GET' && request.method !== 'HEAD') {
      return response(405, 'Method not allowed');
    }

    const url = new URL(request.url);
    if (!url.pathname.startsWith(PREFIX)) return response(404, 'Not found');

    let key: string;
    try {
      key = decodeURIComponent(url.pathname.slice(PREFIX.length));
    } catch {
      return response(400, 'Invalid object path');
    }

    const segments = key.split('/');
    if (!key || segments.some((segment) => !segment || segment === '.' || segment === '..') || key.includes('\\') || key.includes('\0')) {
      return response(400, 'Invalid object path');
    }

    const object = await env.PRODUCT_IMAGES.get(key);
    if (!object) return response(404, 'Not found');

    const etag = object.httpEtag;
    if (request.headers.get('If-None-Match')?.split(',').map((value) => value.trim()).includes(etag)) {
      return new Response(null, { status: 304, headers: { ETag: etag } });
    }

    const headers = new Headers();
    object.writeHttpMetadata(headers);
    headers.set('ETag', etag);
    headers.set('Cache-Control', 'public, max-age=3600, s-maxage=86400, stale-while-revalidate=604800');
    headers.set('X-Content-Type-Options', 'nosniff');
    if (!headers.has('Content-Type')) headers.set('Content-Type', 'application/octet-stream');

    return new Response(request.method === 'HEAD' ? null : object.body, { headers });
  },
};
