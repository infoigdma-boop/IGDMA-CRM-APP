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
    if (trimmed.length <= 32000 && SAFE_RASTER_DATA_URL_RE.test(trimmed)) {
      return trimmed;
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
      if (typeof reader.result === 'string') resolve(reader.result);
      else reject(new Error('Unable to read image file.'));
    };
    reader.onerror = () => reject(new Error('Unable to read image file.'));
    reader.readAsDataURL(file);
  });
}

/**
 * Loads an image selected from the user's device, center-crops it to a 1:1 square,
 * and compresses it to a crisp WebP/JPEG data URL guaranteed to fit safely within
 * Firestore limits (~4–18 KB) with zero external storage costs.
 */
export async function processAvatarFileFromDevice(file: File): Promise<string> {
  const mime = (file.type || '').toLowerCase();
  if (mime && (!mime.startsWith('image/') || mime.includes('svg'))) {
    throw new Error('Please select a JPG, PNG, WebP, or GIF image.');
  }
  if (file.size > MAX_SOURCE_FILE_BYTES) {
    throw new Error('Please pick an image smaller than 15 MB.');
  }

  let objectUrl: string | null = null;
  let img: HTMLImageElement;
  try {
    if (typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function') {
      objectUrl = URL.createObjectURL(file);
      img = await loadImageElement(objectUrl);
    } else {
      const rawUrl = await readFileAsDataUrl(file);
      img = await loadImageElement(rawUrl);
    }
  } finally {
    if (objectUrl) {
      URL.revokeObjectURL(objectUrl);
    }
  }

  const srcW = img.naturalWidth || img.width;
  const srcH = img.naturalHeight || img.height;
  if (!srcW || !srcH) {
    throw new Error('Invalid image dimensions. Try another photo.');
  }

  const cropSide = Math.min(srcW, srcH);
  const sx = Math.max(0, Math.floor((srcW - cropSide) / 2));
  const sy = Math.max(0, Math.floor((srcH - cropSide) / 2));

  const targetSizes = [160, 128, 96];
  const qualities = [0.84, 0.72, 0.6, 0.48];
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
    ctx.drawImage(img, sx, sy, cropSide, cropSide, 0, 0, dim, dim);

    for (const fmt of formats) {
      for (const q of qualities) {
        const dataUrl = canvas.toDataURL(fmt, q);
        if (
          dataUrl.startsWith(`data:${fmt};base64,`) &&
          dataUrl.length <= MAX_AVATAR_DATA_URL_LENGTH &&
          SAFE_RASTER_DATA_URL_RE.test(dataUrl)
        ) {
          return dataUrl;
        }
      }
    }
  }

  throw new Error('Could not compress this image small enough. Please pick a simpler photo.');
}
