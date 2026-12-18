// Placeholder home page: shows what this address points at. The landing page, sign-up and the
// booking app replace it in later PRs.
import { redirect, notFound } from 'next/navigation';
import { currentPlace } from '../lib/request.js';
import { platformDomain } from '../lib/platform.js';

export const dynamic = 'force-dynamic';

export default async function Home() {
  const place = await currentPlace();
  if (place.kind === 'moved') redirect('https://' + place.to);
  if (place.kind === 'none') {
    // No unit here. Before a platform address is set, the bare app still shows the platform page.
    if (await platformDomain()) notFound();
  }
  if (place.kind === 'unit') {
    const u = place.unit;
    const paused = u.status === 'suspended';
    return (
      <main className="wrap"><div className="card">
        <span className="tag">{paused ? 'Paused' : u.status === 'live' ? 'Live' : 'Setting up'}</span>
        <h1>{u.name}</h1>
        <p>{paused ? 'Booking for this unit is paused. Please contact your unit.' : 'Forefirst Booking for this unit opens here soon.'}</p>
      </div></main>
    );
  }
  return (
    <main className="wrap"><div className="card">
      <span className="tag">Coming soon</span>
      <h1>Forefirst Booking</h1>
      <p>Guest rooms and bands for every unit, booked from a phone and approved by the CO.</p>
    </div></main>
  );
}
