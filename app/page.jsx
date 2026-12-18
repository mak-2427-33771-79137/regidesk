// Home: a unit's booking screen once signed in; otherwise what this address points at.
// The landing page and sign-up replace the platform placeholder in later PRs.
import { redirect, notFound } from 'next/navigation';
import { currentVisit } from '../lib/session.js';
import { fullName } from '../lib/util.js';
import { platformDomain } from '../lib/platform.js';
import { bookingData } from '../lib/booking.js';
import BookingApp from './BookingApp.jsx';

export const dynamic = 'force-dynamic';

export default async function Home() {
  const { place, user } = await currentVisit();
  if (place.kind === 'moved') redirect('https://' + place.to);
  if (place.kind === 'none') {
    // No unit here. Before a platform address is set, the bare app still shows the platform page.
    if (await platformDomain()) notFound();
  }
  if (place.kind === 'unit') {
    const u = place.unit;
    const paused = u.status === 'suspended';
    if (user && !paused) return <BookingApp initial={await bookingData(u, user)} unitName={u.name} user={fullName(user)} />;
    return (
      <main className="wrap"><div className="card">
        <span className="tag">{paused ? 'Paused' : u.status === 'live' ? 'Live' : 'Setting up'}</span>
        <h1>{u.name}</h1>
        <p>{paused ? 'Booking for this unit is paused. Please contact your unit.' : 'Forefirst Booking for this unit opens here soon.'}</p>
        {!paused && (<a className="primary" href="/login" style={{ display: 'inline-flex', alignItems: 'center', padding: '0 22px', height: 48, marginTop: 18 }}>Sign in</a>)}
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
