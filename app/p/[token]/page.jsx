// A band booking's own page, from the link in the WhatsApp to the person booking: the amount due, where to pay,
// and the screenshot upload. No sign-in; the link's random token is the key, and only at this unit's address.
import { notFound, redirect } from 'next/navigation';
import { currentPlace } from '../../../lib/request.js';
import { payPage } from '../../../lib/bandlink.js';
import PayUpload from './PayUpload.jsx';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Band booking · payment', robots: { index: false } };
const inr = (n) => `₹${Number(n || 0).toLocaleString('en-IN')}`;

export default async function Pay({ params }) {
  const place = await currentPlace();
  const { token } = await params;
  if (place.kind === 'moved') redirect(`https://${place.to}/p/${encodeURIComponent(token)}`);
  if (place.kind !== 'unit') notFound();
  const p = await payPage(place.unit, token);
  if (!p) notFound();
  const off = p.status !== 'confirmed';
  return (
    <main className="wrap"><div className="card guest pay" style={{ '--tint': place.unit.tint || '#0F6B47' }}>
      <span className={`tag${off ? ' off' : ''}`}>{off ? 'Cancelled' : p.band}</span>
      <h1>{p.occasion}</h1>
      <p>Jai Hind {p.who}. {place.unit.name}</p>
      <dl className="stay">
        <div><dt>When</dt><dd>{p.when}</dd></div>
        {p.venue && <div><dt>Venue</dt><dd>{p.venue}</dd></div>}
        {p.due && <div><dt>{p.due === 'advance' ? 'Advance' : 'Balance'}</dt><dd className="pay-amt">{inr(p.amount)}</dd></div>}
      </dl>
      {off ? <p className="small">This band booking has been cancelled. Please contact the unit.</p>
        : p.nocharge ? <p className="small okline">There is nothing to pay for this booking.</p>
        : !p.due ? <p className="small okline">✓ Paid in full. Thank you.</p> : (
          <>
            {p.advPaid > 0 && <p className="small okline">✓ Advance of {inr(p.advPaid)} received. Your date is booked.</p>}
            <div className="pay-to">
              <b>Pay to</b>
              {p.account.length ? p.account.map((x) => <span key={x}>{x}</span>) : <span>The unit will share its account details with you.</span>}
            </div>
            <PayUpload token={token} done={p.uploaded} kind={p.due} />
          </>
        )}
    </div></main>
  );
}
