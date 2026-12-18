// The host a visit came to, and what it points at. Used by pages and API routes.
import { headers } from 'next/headers';
import { resolveHost } from './unit.js';

export async function requestHost() {
  const h = await headers();
  // Hostinger's front server passes the visitor's host in x-forwarded-host
  return (h.get('x-forwarded-host') || h.get('host') || '').split(',')[0].trim();
}

export async function currentPlace() {
  return resolveHost(await requestHost());
}
