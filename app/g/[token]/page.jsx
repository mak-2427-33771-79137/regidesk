// The guest's own page, from the link in their WhatsApp: their stay at this unit's mess. No sign-in; the
// link's random token is the key, and it only opens a booking of the unit at this address.
import { notFound, redirect } from 'next/navigation';
import { currentPlace } from '../../../lib/request.js';
import { guestPage } from '../../../lib/guestwa.js';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Your stay · Forefirst Booking', robots: { index: false } };

export default async function Guest({ params }) {
  const place = await currentPlace();
  const { token } = await params;
  if (place.kind === 'moved') redirect(`https://${place.to}/g/${encodeURIComponent(token)}`);
  if (place.kind !== 'unit') notFound();
  const g = await guestPage(place.unit, token);
  if (!g) notFound();
  const off = g.status === 'cancelled';
  return (
    <main className="wrap"><div className="card guest" style={{ '--tint': place.unit.tint || '#0F6B47' }}>
      <span className={`tag${off ? ' off' : ''}`}>{off ? 'Cancelled' : g.over ? 'Stay over' : 'Confirmed'}</span>
      <h1>Jai Hind {g.who}</h1>
      <p>{off ? `Your guest room booking at ${g.place} has been cancelled.` : `Your guest room at ${g.place} is confirmed.`}</p>
      <dl className="stay">
        <div><dt>Arrival</dt><dd>{g.arrival}</dd></div>
        <div><dt>Departure</dt><dd>{g.departure}</dd></div>
        <div><dt>Guests</dt><dd>{g.guests}</dd></div>
      </dl>
      {!off && !g.over && <p className="small">Plans changed? Please tell the officer who booked for you, or the mess.</p>}
    </div></main>
  );
}
