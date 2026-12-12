import { createHash } from 'node:crypto';
import { fetchWithTimeout } from './external-request.js';

export interface CloudinaryConfig {
  cloudName: string;
  apiKey: string;
  apiSecret: string;
}

export function resolveCloudinaryConfig(): CloudinaryConfig {
  const rawUrl = process.env.CLOUDINARY_URL?.trim();
  if (rawUrl) {
    // Parse cloudinary://<apiKey>:<apiSecret>@<cloudName> without URL.password to keep secret typing explicit.
    const match = /^cloudinary:\/\/([^:/?#]+):([^@/?#]+)@([^/?#]+)/i.exec(rawUrl);
    if (match) {
      const apiKey = decodeURIComponent(match[1]);
      const apiSecret = decodeURIComponent(match[2]);
      const cloudName = match[3];
      if (cloudName && apiKey && apiSecret) {
        return { cloudName, apiKey, apiSecret };
      }
    }
  }

  const cloudName = process.env.CLOUDINARY_CLOUD_NAME?.trim() ?? '';
  const apiKey = process.env.CLOUDINARY_API_KEY?.trim() ?? '';
  const apiSecret = process.env.CLOUDINARY_API_SECRET?.trim() ?? '';
  if (!cloudName || !apiKey || !apiSecret) {
    throw new Error('Cloudinary storage is not configured.');
  }
  return { cloudName, apiKey, apiSecret };
}

export function signCloudinaryParams(
  params: Record<string, string>,
  apiSecret: string,
): string {
  const serialized = Object.keys(params)
    .sort()
    .map((key) => `${key}=${params[key]}`)
    .join('&');
  return createHash('sha256').update(`${serialized}${apiSecret}`).digest('hex');
}

export async function uploadCloudinaryImage(
  config: CloudinaryConfig,
  options: {
    buffer: Buffer;
    filename: string;
    mimeType: string;
    publicId: string;
    overwrite?: boolean;
    invalidate?: boolean;
  },
): Promise<{ secureUrl?: string; errorMessage?: string; ok: boolean }> {
  const timestamp = String(Math.floor(Date.now() / 1000));
  const signParams: Record<string, string> = {
    ...(options.invalidate !== false ? { invalidate: 'true' } : {}),
    ...(options.overwrite !== false ? { overwrite: 'true' } : {}),
    public_id: options.publicId,
    timestamp,
  };
  const signature = signCloudinaryParams(signParams, config.apiSecret);
  const formData = new FormData();
  formData.append('file', new Blob([new Uint8Array(options.buffer)], { type: options.mimeType }), options.filename);
  formData.append('api_key', config.apiKey);
  formData.append('timestamp', timestamp);
  formData.append('public_id', options.publicId);
  if (options.overwrite !== false) formData.append('overwrite', 'true');
  if (options.invalidate !== false) formData.append('invalidate', 'true');
  formData.append('signature', signature);

  const response = await fetchWithTimeout(
    `https://api.cloudinary.com/v1_1/${encodeURIComponent(config.cloudName)}/image/upload`,
    { method: 'POST', body: formData },
  );
  const payload = (await response.json()) as { secure_url?: string; error?: { message?: string } };
  return {
    ok: response.ok && Boolean(payload.secure_url),
    secureUrl: payload.secure_url,
    errorMessage: payload.error?.message,
  };
}

export async function destroyCloudinaryImage(
  config: CloudinaryConfig,
  publicId: string,
): Promise<{ ok: boolean; result?: string; errorMessage?: string }> {
  const timestamp = String(Math.floor(Date.now() / 1000));
  const signature = signCloudinaryParams(
    { invalidate: 'true', public_id: publicId, timestamp },
    config.apiSecret,
  );
  const formData = new FormData();
  formData.append('api_key', config.apiKey);
  formData.append('timestamp', timestamp);
  formData.append('public_id', publicId);
  formData.append('invalidate', 'true');
  formData.append('signature', signature);

  const response = await fetchWithTimeout(
    `https://api.cloudinary.com/v1_1/${encodeURIComponent(config.cloudName)}/image/destroy`,
    { method: 'POST', body: formData },
  );
  const payload = (await response.json()) as { result?: string; error?: { message?: string } };
  return {
    ok: response.ok && !payload.error,
    result: payload.result,
    errorMessage: payload.error?.message,
  };
}
