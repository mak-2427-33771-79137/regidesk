// The Google step, always on the platform's own address (the one address listed in Google Cloud).
// It only shows Google's button; the unit's address checks the result.
import { notFound } from 'next/navigation';
import { currentPlace } from '../../lib/request.js';
import { resolveHost } from '../../lib/unit.js';
import { normalizeHost } from '../../lib/platform.js';
import { googleClientId, googleOn } from '../../lib/google.js';
import GoogleStep from './GoogleStep.jsx';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Continue with Google · Regidesk', robots: { index: false } };

export default async function GooglePage({ searchParams }) {
  const sp = await searchParams;
  const place = await currentPlace();
  if (place.kind !== 'platform' || !(await googleOn())) notFound();
  const back = normalizeHost(sp.back);
  const n = String(sp.n || '');
  // the token only ever goes back to an address of the unit it was asked for
  const to = back ? await resolveHost(back) : null;
  if (!to || to.kind !== 'unit' || to.unit.slug !== sp.unit || !/^[0-9a-f]{64}$/.test(n)) notFound();
  return (
    <main className="wrap">
      <GoogleStep clientId={await googleClientId()} nonce={n} back={back} mode={sp.mode === 'link' ? 'link' : 'login'} unitName={to.unit.name} />
    </main>
  );
}
