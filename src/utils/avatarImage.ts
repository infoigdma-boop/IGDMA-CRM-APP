const MAX_AVATAR_URL_LENGTH = 600;
export const MAX_AVATAR_DATA_URL_LENGTH = 30000;
const MAX_SOURCE_FILE_BYTES = 15 * 1024 * 1024; // 15 MB

const SAFE_RASTER_DATA_URL_RE =
  /^data:image\/(jpeg|jpg|png|webp|gif);base64,[A-Za-z0-9+/=]+$/i;

/**
 * Validates either an empty string (clear photo), a safe https:// image URL,
 * or a bounded raster base64 data URL (JPEG/PNG/WebP/GIF).
 * Blocks svg+xml, html, or oversized payloads.
 */
export function sanitizeProfilePhotoInput(raw: string): string | null {
  const trimmed = (raw || '').trim();
  if (!trimmed) return '';
  if (trimmed.startsWith('data:')) {
    const normalized = trimmed.replace(/\s+/g, '');
    if (normalized.length <= 32000 && SAFE_RASTER_DATA_URL_RE.test(normalized)) {
      return normalized;
    }
    return null;
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'https:') {
      return trimmed.slice(0, MAX_AVATAR_URL_LENGTH);
    }
    return null;
  } catch {
    return null;
  }
}

function loadImageElement(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Could not read the selected image.'));
    img.src = src;
  });
}

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string' && reader.result.length > 0) {
        resolve(reader.result);
      } else {
        reject(new Error('Unable to read image file.'));
      }
    };
    reader.onerror = () => reject(new Error('Unable to read image file.'));
    reader.readAsDataURL(file);
  });
}

interface DecodedImageSource {
  drawable: CanvasImageSource;
  width: number;
  height: number;
  cleanup: () => void;
}

async function decodeImageFromFile(file: File): Promise<DecodedImageSource> {
  // 1. Prefer createImageBitmap (handles EXIF orientation & Android content:// streams directly)
  if (typeof createImageBitmap === 'function') {
    try {
      const bitmap = await createImageBitmap(file);
      if (bitmap.width > 0 && bitmap.height > 0) {
        return {
          drawable: bitmap,
          width: bitmap.width,
          height: bitmap.height,
          cleanup: () => {
            try {
              bitmap.close();
            } catch {
              // ignore cleanup errors
            }
          },
        };
      }
      bitmap.close();
    } catch {
      // Fall through to FileReader / ObjectURL
    }
  }

  // 2. FileReader data URL (works reliably inside Android WebView WebChromeClient)
  try {
    const rawUrl = await readFileAsDataUrl(file);
    const img = await loadImageElement(rawUrl);
    const width = img.naturalWidth || img.width;
    const height = img.naturalHeight || img.height;
    if (width > 0 && height > 0) {
      return { drawable: img, width, height, cleanup: () => {} };
    }
  } catch {
    // Fall through to ObjectURL
  }

  // 3. ObjectURL fallback
  if (typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function') {
    const objectUrl = URL.createObjectURL(file);
    try {
      const img = await loadImageElement(objectUrl);
      const width = img.naturalWidth || img.width;
      const height = img.naturalHeight || img.height;
      if (width > 0 && height > 0) {
        return {
          drawable: img,
          width,
          height,
          cleanup: () => URL.revokeObjectURL(objectUrl),
        };
      }
      URL.revokeObjectURL(objectUrl);
    } catch (err) {
      URL.revokeObjectURL(objectUrl);
      throw err;
    }
  }

  throw new Error('Could not read the selected image. Try picking a JPG or PNG photo.');
}

/**
 * Loads an image selected from the user's device, center-crops it to a 1:1 square,
 * and compresses it to a crisp WebP/JPEG data URL guaranteed to fit safely within
 * Firestore limits (~4–18 KB) with zero external storage costs.
 */
export async function processAvatarFileFromDevice(file: File): Promise<string> {
  const mime = (file.type || '').toLowerCase();
  const isBlockedNonRaster =
    mime.includes('svg') ||
    mime.startsWith('video/') ||
    mime.startsWith('audio/') ||
    mime === 'application/pdf' ||
    mime.startsWith('text/');

  if (isBlockedNonRaster) {
    throw new Error('Please select a JPG, PNG, WebP, or GIF image.');
  }
  if (mime && !mime.startsWith('image/') && mime !== 'application/octet-stream') {
    throw new Error('Please select a JPG, PNG, WebP, or GIF image.');
  }
  if (file.size > MAX_SOURCE_FILE_BYTES) {
    throw new Error('Please pick an image smaller than 15 MB.');
  }

  const decoded = await decodeImageFromFile(file);
  try {
    const cropSide = Math.min(decoded.width, decoded.height);
    const sx = Math.max(0, Math.floor((decoded.width - cropSide) / 2));
    const sy = Math.max(0, Math.floor((decoded.height - cropSide) / 2));

    const targetSizes = [160, 128, 96, 64];
    const qualities = [0.84, 0.72, 0.6, 0.48, 0.35];
    const formats: ('image/webp' | 'image/jpeg')[] = ['image/webp', 'image/jpeg'];

    for (const dim of targetSizes) {
      const canvas = document.createElement('canvas');
      canvas.width = dim;
      canvas.height = dim;
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        throw new Error('Image processing is not supported on this browser.');
      }
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, dim, dim);
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(decoded.drawable, sx, sy, cropSide, cropSide, 0, 0, dim, dim);

      for (const fmt of formats) {
        for (const q of qualities) {
          const dataUrl = canvas.toDataURL(fmt, q).replace(/\s+/g, '');
          if (
            dataUrl.startsWith(`data:${fmt};base64,`) &&
            dataUrl.length <= MAX_AVATAR_DATA_URL_LENGTH &&
            SAFE_RASTER_DATA_URL_RE.test(dataUrl)
          ) {
            return dataUrl;
          }
        }
      }

      if (dim === 64) {
        const pngFallback = canvas.toDataURL('image/png').replace(/\s+/g, '');
        if (
          pngFallback.length <= MAX_AVATAR_DATA_URL_LENGTH &&
          SAFE_RASTER_DATA_URL_RE.test(pngFallback)
        ) {
          return pngFallback;
        }
      }
    }
  } finally {
    decoded.cleanup();
  }

  throw new Error('Could not compress this image small enough. Please pick another photo.');
}
