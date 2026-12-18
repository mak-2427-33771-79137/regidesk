import { redirect, notFound } from 'next/navigation';
import { currentPlace } from '../../lib/request.js';
import { platformDomain } from '../../lib/platform.js';
import SignupForm from './SignupForm.jsx';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Register your unit · Forefirst Booking' };

export default async function Signup() {
  const place = await currentPlace();
  const pd = await platformDomain();
  if (place.kind === 'moved') redirect('https://' + place.to + '/signup');
  if (place.kind === 'unit') redirect('/');
  if (place.kind === 'none' && pd) notFound();
  return (
    <main className="signin">
      <section className="signin-side" style={{ '--tint': '#0F6B47' }}>
        <div className="orb" aria-hidden="true" />
        <a href="/" className="kicker" style={{ textDecoration: 'none' }}>FOREFIRST BOOKING</a>
        <h1>Register your unit</h1>
        <p className="lede">Two minutes. You become the unit’s Super Admin, then add your guest rooms and your people.</p>
      </section>
      <section className="signin-main">
        <SignupForm domain={pd || 'your-address'} />
      </section>
    </main>
  );
}
