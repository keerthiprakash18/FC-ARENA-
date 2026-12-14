export interface PrepareLogoOptions {
  maxRawBytes?: number;
  maxOutputBytes?: number;
  maxDimension?: number;
  square?: boolean;
  label?: string;
}

const DEFAULT_MAX_RAW_BYTES = 15 * 1024 * 1024;
const DEFAULT_MAX_OUTPUT_BYTES = 4 * 1024 * 1024;
const ALLOWED_MIME_TYPES = new Set([
  "image/png",
  "image/jpeg",
  "image/webp",
]);

function normalizeMime(mime: string): string {
  const lower = mime.trim().toLowerCase();
  if (lower === "image/jpg" || lower === "image/pjpeg") return "image/jpeg";
  return lower;
}

function isSupportedFileHint(file: File): boolean {
  const mime = normalizeMime(file.type);
  if (mime) {
    if (mime.startsWith("image/")) return true;
    // Hardened Android WebView providers can report generic octet-stream for gallery images.
    if (mime === "application/octet-stream") {
      return !file.name || /\.(png|jpe?g|webp|avif|gif|bmp|heic|heif)$/i.test(file.name);
    }
    return false;
  }
  // Android content:// URIs frequently omit file.type; accept unless filename is clearly non-image.
  if (!file.name || !file.name.includes(".")) return true;
  return /\.(png|jpe?g|webp|avif|gif|bmp|heic|heif)$/i.test(file.name);
}

function loadHtmlImage(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("The selected image could not be decoded."));
    img.src = url;
  });
}

function canvasToBlob(
  canvas: HTMLCanvasElement,
  mimeType: string,
  quality?: number,
): Promise<Blob | null> {
  return new Promise((resolve) => {
    try {
      canvas.toBlob((blob) => resolve(blob), mimeType, quality);
    } catch {
      resolve(null);
    }
  });
}

/**
 * Validates and normalizes logo uploads from browsers and Android WebView pickers.
 * Oversized or non-standard image formats (including empty-MIME content:// picks) are
 * cleanly resized and encoded before multipart upload.
 */
export async function prepareLogoUpload(
  file: File,
  {
    maxRawBytes = DEFAULT_MAX_RAW_BYTES,
    maxOutputBytes = DEFAULT_MAX_OUTPUT_BYTES,
    maxDimension = 512,
    square = true,
    label = "Logo",
  }: PrepareLogoOptions = {},
): Promise<File> {
  if (!file || file.size === 0) {
    throw new Error(`Select a ${label.toLowerCase()} image to upload.`);
  }
  if (file.size > maxRawBytes) {
    const maxMb = Math.round(maxRawBytes / (1024 * 1024));
    throw new Error(`${label} source file must be ${maxMb} MB or smaller.`);
  }
  if (!isSupportedFileHint(file)) {
    throw new Error("Use a PNG, JPG, JPEG, WEBP, or gallery photo.");
  }

  const normalizedMime = normalizeMime(file.type);
  const canUseCanvas =
    typeof document !== "undefined" &&
    typeof URL !== "undefined" &&
    typeof URL.createObjectURL === "function";

  if (!canUseCanvas) {
    if (ALLOWED_MIME_TYPES.has(normalizedMime) && file.size <= maxOutputBytes) {
      return normalizedMime !== file.type
        ? new File([file], file.name || "logo.jpg", { type: normalizedMime })
        : file;
    }
    throw new Error(`${label} must be PNG, JPG or WEBP.`);
  }

  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await loadHtmlImage(objectUrl);
    const width = img.naturalWidth;
    const height = img.naturalHeight;
    if (!width || !height || width * height > 64_000_000) {
      throw new Error(`${label} dimensions are too large to process.`);
    }

    const alreadyClean =
      ALLOWED_MIME_TYPES.has(normalizedMime) &&
      file.size <= Math.min(maxOutputBytes, 1.5 * 1024 * 1024) &&
      width >= 64 &&
      height >= 64 &&
      width <= 4096 &&
      height <= 4096;

    if (alreadyClean) {
      return normalizedMime !== file.type
        ? new File([file], file.name || "logo.jpg", { type: normalizedMime })
        : file;
    }

    const canvas = document.createElement("canvas");
    const ctx = canvas.getContext("2d");
    if (!ctx) {
      if (ALLOWED_MIME_TYPES.has(normalizedMime) && file.size <= maxOutputBytes) {
        return normalizedMime !== file.type
          ? new File([file], file.name || "logo.jpg", { type: normalizedMime })
          : file;
      }
      throw new Error("Image processing is unavailable in this browser.");
    }

    if (square) {
      const target = Math.max(128, Math.min(maxDimension, Math.max(width, height, 256)));
      canvas.width = target;
      canvas.height = target;
      const scale = Math.max(target / width, target / height);
      const drawWidth = width * scale;
      const drawHeight = height * scale;
      ctx.drawImage(
        img,
        (target - drawWidth) / 2,
        (target - drawHeight) / 2,
        drawWidth,
        drawHeight,
      );
    } else {
      const largest = Math.max(width, height);
      const scale =
        largest > maxDimension
          ? maxDimension / largest
          : largest < 128
            ? 256 / largest
            : 1;
      canvas.width = Math.max(1, Math.round(width * scale));
      canvas.height = Math.max(1, Math.round(height * scale));
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    }

    const webpBlob = await canvasToBlob(canvas, "image/webp", 0.9);
    if (webpBlob && webpBlob.type === "image/webp" && webpBlob.size <= maxOutputBytes) {
      return new File([webpBlob], "logo.webp", { type: "image/webp" });
    }

    const jpegBlob = await canvasToBlob(canvas, "image/jpeg", 0.88);
    if (jpegBlob && jpegBlob.size <= maxOutputBytes) {
      return new File([jpegBlob], "logo.jpg", { type: "image/jpeg" });
    }

    const pngBlob = await canvasToBlob(canvas, "image/png");
    if (pngBlob && pngBlob.size <= maxOutputBytes) {
      return new File([pngBlob], "logo.png", { type: "image/png" });
    }

    throw new Error(`${label} could not be compressed below upload size limit.`);
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}
