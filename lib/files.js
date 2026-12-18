// Uploaded files (payment screenshots), as Forefirst Booking keeps them (kainlee lib/taskFiles.js): on the
// server's disk OUTSIDE the app folder, so a redeploy never wipes them, and never public: they are served only
// to signed-in people who may see them. The file type is checked from its first bytes, not the browser's word.
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';

export const MAX_FILE = 10 * 1024 * 1024; // 10 MB
export const ALLOWED = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/heic': 'heic', 'image/heif': 'heif', 'application/pdf': 'pdf' };
export const TYPES = Object.fromEntries(Object.entries(ALLOWED).map(([m, e]) => [e, m]));

export const filesDir = () => process.env.FILES_DIR || path.join(os.homedir(), 'regidesk-files');
const NAME = /^[a-zA-Z0-9_-]{16,60}\.[a-z]{3,4}$/;
const safe = (stored) => {
  if (!NAME.test(String(stored))) throw new Error('bad file name');
  return path.join(filesDir(), stored);
};

export function sniff(buf, claimed) {
  const b = buf.subarray(0, 16);
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
  if (b[0] === 0x89 && b.toString('latin1', 1, 4) === 'PNG') return 'image/png';
  if (b.toString('latin1', 0, 4) === 'RIFF' && b.toString('latin1', 8, 12) === 'WEBP') return 'image/webp';
  if (b.toString('latin1', 0, 5) === '%PDF-') return 'application/pdf';
  if (b.toString('latin1', 4, 8) === 'ftyp' && /heic|heix|mif1|msf1|heif/.test(b.toString('latin1', 8, 12))) return claimed === 'image/heif' ? 'image/heif' : 'image/heic';
  return null;
}

export async function saveFile(buf, mime) {
  await fs.mkdir(filesDir(), { recursive: true, mode: 0o700 });
  const stored = `${crypto.randomBytes(18).toString('base64url')}.${ALLOWED[mime]}`;
  await fs.writeFile(safe(stored), buf, { mode: 0o600, flag: 'wx' });
  return stored;
}

export const readFile = (stored) => fs.readFile(safe(stored));

/** Erase files for good. Missing files are ignored. */
export async function eraseFiles(names) {
  for (const s of names.filter(Boolean)) {
    try { await fs.unlink(safe(s)); } catch (e) { if (e.code !== 'ENOENT') console.error('[regidesk] erase', s, e.message); }
  }
}
