import crypto from 'node:crypto';

/** Any way of writing an Indian mobile → its 10 digits ('+91 98123 45678' → '9812345678'). */
export const mobile10 = (v) => {
  const d = String(v || '').replace(/\D/g, '');
  if (d.length === 12 && d.startsWith('91')) return d.slice(2);
  if (d.length === 11 && d.startsWith('0')) return d.slice(1);
  return d;
};
export const isMobile = (m) => /^[6-9]\d{9}$/.test(m);
export const sha = (v) => crypto.createHash('sha256').update(String(v)).digest('hex');
export const masked = (m) => `••••• •${String(m).slice(-4)}`;
export const fullName = (u) => [u?.rank, u?.name].filter(Boolean).join(' ');

/** A message for the person, shown on the page. status: the HTTP status to answer with. */
export class UserError extends Error {
  constructor(message, status = 400) { super(message); this.status = status; }
}
