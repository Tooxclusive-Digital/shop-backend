/**
 * The ready-made copies of a photo.
 *
 * The storefront used to resize a photo when the first shopper asked for
 * it, which took up to 2.5 s, and forgot the copies on every release. Now
 * the backend makes them once, when the photo is uploaded, and they stay
 * in the bucket beside the original:
 *
 *   companies/1/products/a.webp                    the upload
 *   companies/1/products/a.webp.sizes/1200.webp    1200px wide
 *   companies/1/products/a.webp.sizes/blur.webp    a blur for inside the page
 *
 * Beside the original, so whatever deletes a company's files by folder
 * takes them too. The storefront builds the same names: change the widths
 * in both places (shop-storefront, src/shared/photos/photo-sizes.ts).
 */
export const PHOTO_WIDTHS = [128, 256, 384, 640, 828, 1200, 1920, 2560];

/** Wide enough to hint at the photo, small enough to go inside the page. */
export const BLUR_WIDTH = 16;

const FOLDER = '.sizes/';
const PHOTO = /\.(jpe?g|jfif|png|webp|avif)$/i;

/** Whether a file is an uploaded photo, and not one of these copies. */
export function isPhotoKey(key: string | null | undefined): key is string {
  return !!key && PHOTO.test(key) && !key.includes(FOLDER);
}

export function photoSizeKey(key: string, size: number | 'blur'): string {
  return `${key}${FOLDER}${size}.webp`;
}

/** Every copy a photo can have; none for a file that isn't a photo. */
export function photoSizeKeys(key: string): string[] {
  if (!isPhotoKey(key)) return [];
  return (['blur', ...PHOTO_WIDTHS] as const).map((size) =>
    photoSizeKey(key, size),
  );
}

/** The key in an address or a key: its path, as saved in the bucket. */
export function photoKeyOf(urlOrKey: string | null | undefined): string | null {
  const value = urlOrKey?.trim();
  if (!value) return null;
  if (!/^https?:\/\//i.test(value)) return value.replace(/^\/+/, '');
  try {
    return decodeURIComponent(new URL(value).pathname.replace(/^\/+/, ''));
  } catch {
    return null;
  }
}
