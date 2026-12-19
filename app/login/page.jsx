import { redirect, notFound } from 'next/navigation';
import { currentVisit } from '../../lib/session.js';
import LoginForm from './LoginForm.jsx';
import { googleOn } from '../../lib/google.js';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Sign in · Regidesk' };

export default async function Login() {
  const { place, unit, user } = await currentVisit();
  if (place.kind === 'moved') redirect('https://' + place.to + '/login');
  if (!unit) notFound();
  if (user) redirect('/');
  const ini = (unit.short_name || unit.name).replace(/[^A-Za-z0-9 ]/g, '').split(/\s+/).map((w) => (/^\d+$/.test(w) ? w : w[0])).join('').slice(0, 3).toUpperCase();
  return (
    <main className="signin">
      <section className="signin-side" style={{ '--tint': unit.tint || '#0F6B47' }}>
        <div className="orb" aria-hidden="true" />
        <div className="crest" aria-hidden="true">{ini}</div>
        <p className="kicker">REGIDESK</p>
        <h1>{unit.name}</h1>
        <p className="lede">Guest rooms and bands, booked from your phone and approved by the CO.</p>
      </section>
      <section className="signin-main">
        <LoginForm unitName={unit.name} paused={unit.status === 'suspended'} google={await googleOn()} />
      </section>
    </main>
  );
}
