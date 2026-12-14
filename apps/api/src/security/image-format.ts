export function normalizeImageMime(mime: string | undefined): string {
  const lower = (mime ?? '').trim().toLowerCase();
  if (lower === 'image/jpg' || lower === 'image/pjpeg') return 'image/jpeg';
  return lower;
}

// Caller must decode metadata from the bytes; never trust multipart MIME alone.
export function assertImageFormat(mime: string, format: string | undefined): void {
  const formats: Record<string, string> = {
    'image/jpeg': 'jpeg',
    'image/png': 'png',
    'image/webp': 'webp',
  };
  const normalized = normalizeImageMime(mime);
  if (!format || formats[normalized] !== format) {
    throw new Error('Image bytes do not match an allowed MIME type.');
  }
}
