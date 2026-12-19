// Home: a unit's booking screen once signed in; otherwise what this address points at.
// On the platform's own address: the landing page.
import { redirect, notFound } from 'next/navigation';
import { currentVisit } from '../lib/session.js';
import { fullName } from '../lib/util.js';
import { platformDomain } from '../lib/platform.js';
import { bookingData } from '../lib/booking.js';
import { userOut } from '../lib/signin.js';
import { googleOn } from '../lib/google.js';
import BookingApp from './BookingApp.jsx';
import Landing from './Landing.jsx';
import GoLive from './GoLive.jsx';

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
    if (user && !paused) {
      const app = <BookingApp initial={await bookingData(u, user)} unitName={u.name} user={fullName(user)} account={{ ...userOut(user), googleOn: await googleOn() }} />;
      // not live yet: only Super Admins get this far (lib/signin.js), and they see how to go live
      return u.status === 'live' ? app : <><GoLive status={u.status} note={u.suspended_reason} />{app}</>;
    }
    return (
      <main className="wrap"><div className="card">
        <span className="tag">{paused ? 'Paused' : u.status === 'live' ? 'Live' : 'Setting up'}</span>
        <h1>{u.name}</h1>
        <p>{paused ? 'Booking for this unit is paused. Please contact your unit.' : 'Regidesk for this unit opens here soon.'}</p>
        {!paused && (<a className="primary" href="/login" style={{ display: 'inline-flex', alignItems: 'center', padding: '0 22px', height: 48, marginTop: 18 }}>Sign in</a>)}
      </div></main>
    );
  }
  return <Landing />;
}
