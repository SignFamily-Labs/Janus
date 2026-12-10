// Vercel function: stores a launch's image and metadata JSON in Vercel Blob, returns the metadata URI.
// Needs a Blob store connected to the project (Vercel adds BLOB_READ_WRITE_TOKEN itself).
import { put } from '@vercel/blob';
import { prepareUpload, MAX_BODY } from '../../src/sol/upload-lib.mjs';

export default async function handler(req, res) {
  if (req.method !== 'POST') { res.status(405).json({ error: 'POST only' }); return; }
  // Same-site only: the launch page posts here; other sites can't use our storage from a browser.
  const origin = req.headers.origin;
  if (origin && new URL(origin).host !== req.headers.host) { res.status(403).json({ error: 'Not allowed' }); return; }
  try {
    const chunks = []; let size = 0;
    for await (const c of req) { size += c.length; if (size > MAX_BODY) { res.status(413).json({ error: 'Upload too large' }); return; } chunks.push(c); }
    const { bytes, ext, contentType, meta } = prepareUpload(JSON.parse(Buffer.concat(chunks).toString('utf8')));
    const img = await put(`coins/${meta.symbol.toLowerCase()}.${ext}`, bytes, { access: 'public', contentType, addRandomSuffix: true });
    const json = await put(`coins/${meta.symbol.toLowerCase()}.json`, JSON.stringify({ ...meta, image: img.url }), { access: 'public', contentType: 'application/json', addRandomSuffix: true });
    res.status(200).json({ uri: json.url });
  } catch (e) {
    const known = /Image|Name|Symbol|side|image/.test(e.message);
    if (!known) console.error(e);
    res.status(known ? 400 : 500).json({ error: known ? e.message : 'Upload failed' });
  }
}
