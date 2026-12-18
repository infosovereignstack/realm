import type { Attachment } from './data';
import { Ship } from './ship';

export const MAX_BYTES = 50 * 1024 * 1024;

/** Uploads a file to the ship's S3 storage, as chat attachments do. */
export async function uploadFile(file: File): Promise<Attachment> {
  if (file.size > MAX_BYTES) throw new Error('Too large (50 MB at most)');
  const image = file.type.startsWith('image/');
  let size: { width: number; height: number } | null = null;
  if (image) {
    const url = URL.createObjectURL(file);
    size = await measure(url);
    URL.revokeObjectURL(url);
  }
  const data = await base64(file);
  const ext =
    (file.name.includes('.')
      ? file.name.split('.').pop()
      : file.type.split('/')[1]) ?? '';
  try {
    const { url } = await Ship.upload({
      data,
      contentType: file.type,
      ext: ext.toLowerCase().replace(/[^a-z0-9]/g, ''),
    });
    return { url, image, width: size?.width, height: size?.height };
  } catch (e: any) {
    throw new Error(
      e?.code === 'no-storage'
        ? e?.message && e.message !== 'no-storage'
          ? e.message
          : 'To upload pictures, set up S3 storage for your ship in Tlon’s settings (Storage).'
        : e?.message || 'The upload failed.'
    );
  }
}

function base64(file: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => {
      const s = String(r.result);
      resolve(s.slice(s.indexOf(',') + 1));
    };
    r.onerror = () => reject(r.error);
    r.readAsDataURL(file);
  });
}

function measure(
  src: string
): Promise<{ width: number; height: number } | null> {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () =>
      resolve({ width: img.naturalWidth, height: img.naturalHeight });
    img.onerror = () => resolve(null);
    img.src = src;
  });
}
