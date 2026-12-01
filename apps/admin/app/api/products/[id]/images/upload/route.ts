import { NextResponse } from 'next/server';
import { ApiError, withCloudflareAdminParams } from '@/lib/route-handler';

const MAX_IMAGE_BYTES = 20 * 1024 * 1024;
const ALLOWED_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp']);

function isProductImagePath(productId: string, value: unknown): value is string {
  return typeof value === 'string'
    && value.startsWith(`${productId}/`)
    && /^[0-9a-f-]+\/[0-9]{2,3}-[0-9a-f-]+\.(?:jpg|png|webp)$/.test(value);
}

export const POST = withCloudflareAdminParams<{ id: string }>(
  'admin.products.images.upload.cloudflare',
  async ({ requestId, database, productImages }, request, { id }) => {
    const product = await database.prepare('SELECT id FROM products WHERE id = ? LIMIT 1').bind(id).first<{ id: string }>();
    if (!product) throw new ApiError(404, `상품을 찾을 수 없습니다: ${id}`, 'product_not_found');
    const form = await request.formData().catch(() => null);
    const path = form?.get('path');
    const file = form?.get('file');
    if (!isProductImagePath(id, path) || !(file instanceof File) || file.size <= 0) {
      throw new ApiError(400, '이미지 파일 또는 저장 경로가 올바르지 않습니다.', 'invalid_image_upload');
    }
    if (file.size > MAX_IMAGE_BYTES) throw new ApiError(413, '이미지 한 장은 20MB 이하여야 합니다.', 'image_too_large');
    if (!ALLOWED_TYPES.has(file.type)) throw new ApiError(400, 'JPG, PNG, WEBP 이미지만 올릴 수 있습니다.', 'unsupported_image_type');
    const expectedExtension = file.type === 'image/png' ? '.png' : file.type === 'image/webp' ? '.webp' : '.jpg';
    if (!path.endsWith(expectedExtension)) throw new ApiError(400, '파일 형식과 저장 경로가 일치하지 않습니다.', 'image_extension_mismatch');
    if (await productImages.head(path)) throw new ApiError(409, '이미 사용 중인 이미지 경로입니다. 다시 시도해 주세요.', 'image_path_exists');
    await productImages.put(path, new Uint8Array(await file.arrayBuffer()), { httpMetadata: { contentType: file.type } });
    return NextResponse.json({ message: '이미지를 R2에 저장했습니다.', requestId }, { status: 201 });
  },
);
