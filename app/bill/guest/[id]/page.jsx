// A guest's bill, laid out for printing or saving as PDF. Mess staff and approvers of the unit at this address.
import { notFound, redirect } from 'next/navigation';
import { currentVisit } from '../../../../lib/session.js';
import { guestBill, messRates } from '../../../../lib/messbill.js';
import { UserError } from '../../../../lib/util.js';
import { needModule } from '../../../../lib/modules.js';
import PrintButton from '../../PrintButton.jsx';
import { LogoMark } from '../../../Logo.jsx';
import '../../bill.css';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Guest bill' };

const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const inr = (n) => `₹${Number(n || 0).toLocaleString('en-IN')}`;
const short = (day) => `${Number(day.slice(8, 10))} ${MON[Number(day.slice(5, 7)) - 1]}`;
const MEAL = { B: 'Breakfast', L: 'Lunch', D: 'Dinner', T: 'Tea' };
const MODE = { cash: 'cash', upi: 'UPI', card: 'card', unit: 'unit account' };
const when = (iso) => new Date(iso).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false });

export default async function GuestBillPage({ params }) {
  const { place, user } = await currentVisit();
  if (place.kind !== 'unit') notFound();
  if (!user) redirect('/login');
  const { id } = await params;
  let b;
  try { await needModule(place.unit, 'rooms'); b = (await guestBill(place.unit, user, { id })).bill; } catch (e) { if (e instanceof UserError) notFound(); throw e; }
  const rates = await messRates(place.unit);
  return (
    <main className="pb">
      <div className="pb-tools"><a href="/" className="link">‹ Back</a><span className="pb-btns"><a className="ghost sm pb-xl" href={`/api/mess/export?guest=${b.id}`} download>Download Excel</a><PrintButton /></span></div>
      <article className="pb-page">
        <header className="pb-head">
          <div>
            <span className="pb-kicker">OFFICERS’ MESS · {place.unit.name.toUpperCase()}</span>
            <h1>Guest room bill</h1>
            <span className="pb-sub">Bill no. {place.unit.slug.toUpperCase()}/G/{b.id}{b.at ? ` · made ${when(b.at)}` : ''}</span>
          </div>
        </header>
        <div className="pb-facts">
          <div><span>Guest</span><b>{b.who}</b><small>{b.unit}</small></div>
          <div><span>Room</span><b>{b.room}</b><small>{b.nights} {b.nights === 1 ? 'night' : 'nights'}</small></div>
          <div><span>Stay</span><b>{b.span}</b><small>{b.departed ? 'left' : b.arrived ? 'in the room' : 'booked'}</small></div>
        </div>
        <table className="pb-table">
          <tbody>
            <tr className="pb-group"><td colSpan={2}>ROOM</td></tr>
            <tr><td>Room rent · {b.nights} × {inr(b.rate)}</td><td>{inr(b.rent)}</td></tr>
            <tr className="pb-group"><td colSpan={2}>MEALS</td></tr>
            {b.days.filter((x) => x.meals).map((x) => <tr key={x.day}><td>{short(x.day)} · {[...x.meals].map((c) => MEAL[c]).join(', ')}</td><td>{inr(x.amount)}</td></tr>)}
            {b.extras.length > 0 && <tr className="pb-group"><td colSpan={2}>EXTRAS</td></tr>}
            {b.extras.map((x, i) => <tr key={i}><td>{x.name}</td><td>{inr(x.amount)}</td></tr>)}
          </tbody>
        </table>
        <div className="pb-total"><span>{b.status === 'paid' ? 'Total · paid' : 'Total to pay'}</span><b>{inr(b.total)}</b></div>
        {b.status === 'paid'
          ? <p className="pb-paid">Paid by {MODE[b.mode] || b.mode}{b.paidAt ? ` on ${when(b.paidAt)}` : ''}. Thank you.</p>
          : rates.upi && <p className="pb-note"><b>Pay by UPI</b> to {rates.upi}. Put the bill number in the note.</p>}
        <footer className="pb-foot"><span className="pb-made"><LogoMark size={16} tone="mono" />Made in Regidesk. Times in IST.</span>{rates.pmc && <span>PMC: {rates.pmc}</span>}</footer>
      </article>
    </main>
  );
}
