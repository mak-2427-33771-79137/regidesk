// Back from the Google step, on the unit's own address: the token is in the #fragment (never sent to
// a server log); this page posts it to /api/auth, where it is checked with the one-time cookie.
import { notFound } from 'next/navigation';
import { currentPlace } from '../../../lib/request.js';
import GoogleBack from './GoogleBack.jsx';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Signing in · Regidesk', robots: { index: false } };

export default async function Page() {
  const place = await currentPlace();
  if (place.kind !== 'unit') notFound();
  return <main className="wrap"><GoogleBack /></main>;
}
