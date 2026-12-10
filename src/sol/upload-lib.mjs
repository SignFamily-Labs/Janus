// Checks a launch upload before anything is stored. Shared by the Vercel function and the dev server.
import { buildMetadata } from './sol-lib.mjs';

export const MAX_IMAGE = 2 * 1024 * 1024;
export const MAX_BODY = 3 * 1024 * 1024;
const TYPES = { png: 'png', jpeg: 'jpg', webp: 'webp', gif: 'gif' };

export function prepareUpload(body) {
  const { image, meta } = body ?? {};
  const m = /^data:image\/(png|jpeg|webp|gif);base64,([A-Za-z0-9+/=]+)$/.exec(typeof image === 'string' ? image : '');
  if (!m) throw new Error('Image must be PNG, JPEG, WebP or GIF');
  const bytes = Buffer.from(m[2], 'base64');
  if (!bytes.length) throw new Error('Image is empty');
  if (bytes.length > MAX_IMAGE) throw new Error('Image is over 2 MB');
  if (!sniff(bytes, m[1])) throw new Error('Image content does not match its type');
  // Rebuild the metadata from the allowed fields only, so nothing else gets stored.
  const side = /Side:\s*(Bull|Bear)\s*·\s*launched on Janus/i.exec(meta?.description ?? '')?.[1]?.toLowerCase();
  const desc = String(meta?.description ?? '').replace(/\n*Side:\s*(Bull|Bear)\s*·\s*launched on Janus\s*$/i, '');
  const socials = {};
  for (const k of ['twitter', 'telegram', 'website', 'discord']) if (typeof meta?.[k] === 'string' && /^https:\/\//.test(meta[k])) socials[k] = meta[k].slice(0, 200);
  const clean = buildMetadata({ name: meta?.name, symbol: meta?.symbol, description: desc, image: 'pending', side, socials });
  return { bytes, ext: TYPES[m[1]], contentType: 'image/' + m[1], meta: clean };
}

// Check the file's first bytes really are the image type it claims.
function sniff(b, type) {
  const hex = b.subarray(0, 12).toString('hex');
  if (type === 'png') return hex.startsWith('89504e470d0a1a0a');
  if (type === 'jpeg') return hex.startsWith('ffd8ff');
  if (type === 'gif') return hex.startsWith('47494638');
  if (type === 'webp') return hex.startsWith('52494646') && b.subarray(8, 12).toString('ascii') === 'WEBP';
  return false;
}
