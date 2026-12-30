/**
 * Compresses oversized match-result screenshots in the browser before uploading
 * for OCR so mobile players on slow networks finish uploads dramatically faster.
 * Preserves sharp high-resolution text (max 2000px longest side, JPEG q=0.88)
 * and always falls back to the original File if smaller or if Canvas fails.
 */
export async function compressScreenshotForOcr(file: File): Promise<File> {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return file;
  }
  const compressible = new Set(['image/jpeg', 'image/png', 'image/webp']);
  if (!compressible.has(file.type) || file.size <= 650 * 1024) {
    return file;
  }

  try {
    const bitmap = await createImageBitmap(file);
    try {
      const maxEdge = 2000;
      const scale = Math.min(1, maxEdge / Math.max(bitmap.width, bitmap.height));
      const targetWidth = Math.max(320, Math.round(bitmap.width * scale));
      const targetHeight = Math.max(240, Math.round(bitmap.height * scale));

      const canvas = document.createElement('canvas');
      canvas.width = targetWidth;
      canvas.height = targetHeight;
      const ctx = canvas.getContext('2d');
      if (!ctx) return file;

      // White backdrop guarantees transparent PNG regions don't turn black.
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, targetWidth, targetHeight);
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(bitmap, 0, 0, targetWidth, targetHeight);

      const blob = await new Promise<Blob | null>((resolve) =>
        canvas.toBlob(resolve, 'image/jpeg', 0.88),
      );
      if (!blob || blob.size === 0 || blob.size >= file.size * 0.92) {
        return file;
      }

      const stem = file.name.replace(/\.[^.]+$/, '') || 'match-result';
      return new File([blob], `${stem}.jpg`, {
        type: 'image/jpeg',
        lastModified: file.lastModified,
      });
    } finally {
      bitmap.close();
    }
  } catch {
    return file;
  }
}
