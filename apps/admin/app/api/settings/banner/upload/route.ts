import { NextResponse } from 'next/server';
import { ApiError, withCloudflareAdmin } from '@/lib/route-handler';

const MAX_BANNER_BYTES = 20 * 1024 * 1024;
const MIME_EXTENSIONS: Record<string, string> = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' };
const BANNER_PATH = /^banners\/([0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})\.(jpg|png|webp)$/i;

export const POST = withCloudflareAdmin('admin.settings.banner.upload.cloudflare', async ({ requestId, productImages }, request) => {
  const form = await request.formData();
  const file = form.get('file');
  const path = form.get('path');
  if (!(file instanceof File) || typeof path !== 'string') throw new ApiError(400, '배너 파일과 저장 경로가 필요합니다.', 'missing_upload');
  const match = BANNER_PATH.exec(path);
  const extension = MIME_EXTENSIONS[file.type];
  const pathExtension = match?.[2];
  if (!pathExtension || !extension || pathExtension.toLowerCase() !== extension) throw new ApiError(400, '배너 파일 형식 또는 저장 경로가 올바르지 않습니다.', 'invalid_upload');
  if (file.size <= 0 || file.size > MAX_BANNER_BYTES) throw new ApiError(400, '배너 이미지는 20MB 이하여야 합니다.', 'image_too_large');
  if (await productImages.head(path)) throw new ApiError(409, '같은 경로에 이미 파일이 있습니다. 다시 시도해 주세요.', 'upload_path_exists');
  await productImages.put(path, new Uint8Array(await file.arrayBuffer()), { httpMetadata: { contentType: file.type } });
  return NextResponse.json({ path, requestId });
});
