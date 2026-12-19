// An officer's monthly mess bill, laid out for printing or saving as PDF.
// Mess staff and approvers of the unit at this address, or the officer it is for.
import { notFound, redirect } from 'next/navigation';
import { currentVisit } from '../../../../lib/session.js';
import { officerBill } from '../../../../lib/messofficer.js';
import { UserError } from '../../../../lib/util.js';
import PrintButton from '../../PrintButton.jsx';
import { LogoMark } from '../../../Logo.jsx';
import '../../bill.css';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Mess bill' };

const FULL = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const inr = (n) => `₹${Number(n || 0).toLocaleString('en-IN')}`;
const MODE = { upi: 'UPI', cash: 'cash', pay: 'pay roll', cheque: 'cheque', bank: 'bank transfer' };
const day = (iso) => new Date(iso).toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', year: 'numeric' });
const addDays = (iso, n) => new Date(Date.parse(iso) + n * 86400e3).toISOString();

export default async function OfficerBillPage({ params }) {
  const { place, user } = await currentVisit();
  if (place.kind !== 'unit') notFound();
  if (!user) redirect('/login');
  const { id } = await params;
  let r;
  try { r = await officerBill(place.unit, user, { id }); } catch (e) { if (e instanceof UserError) notFound(); throw e; }
  const b = r.bill;
  const [y, m] = b.month.split('-');
  const month = `${FULL[Number(m) - 1]} ${y}`;
  const away = b.away.map((x) => `${Number(x.slice(8))} ${MON[Number(m) - 1]}`);
  const payBy = b.sentAt ? day(addDays(b.sentAt, r.dueDays)) : null;
  return (
    <main className="pb">
      <div className="pb-tools"><a href="/" className="link">‹ Back</a><span className="pb-btns"><a className="ghost sm pb-xl" href={`/api/mess/export?officer=${b.id}`} download>Download Excel</a><PrintButton /></span></div>
      <article className="pb-page">
        <header className="pb-head">
          <span className="pb-kicker">OFFICERS’ MESS · {place.unit.name.toUpperCase()}</span>
          <h1>Mess bill · {month}</h1>
          <span className="pb-sub">Bill no. {place.unit.slug.toUpperCase()}/{b.month}/{b.id}{b.madeAt ? ` · made ${day(b.madeAt)}` : ''}</span>
        </header>
        <div className="pb-facts">
          <div><span>Officer</span><b>{b.who}</b></div>
          <div><span>Dined in</span><b>{b.dined} of {b.days} days</b><small>{away.length ? `away ${away.join(', ')}` : 'every day'}</small></div>
          <div><span>{b.status === 'paid' ? 'Paid' : 'Pay by'}</span><b>{b.status === 'paid' ? day(b.paidAt) : payBy || `within ${r.dueDays} days`}</b>{b.status !== 'paid' && r.upi && <small>UPI {r.upi}</small>}</div>
        </div>
        <table className="pb-table">
          <tbody>
            <tr className="pb-group"><td colSpan={2}>MESSING</td></tr>
            <tr><td>Daily messing · {b.dined} days × {inr(b.daily)}</td><td>{inr(b.messing)}</td></tr>
            {b.extras.length > 0 && <tr className="pb-group"><td colSpan={2}>EXTRAS</td></tr>}
            {b.extras.map((x, i) => <tr key={`x${i}`}><td>{x.name}</td><td>{inr(x.amount)}</td></tr>)}
            {b.subs.length > 0 && <tr className="pb-group"><td colSpan={2}>SUBSCRIPTIONS</td></tr>}
            {b.subs.map((x, i) => <tr key={`s${i}`}><td>{x.name}</td><td>{inr(x.amount)}</td></tr>)}
            {b.brought > 0 && <><tr className="pb-group"><td colSpan={2}>FROM LAST MONTH</td></tr><tr><td>Last month’s bill not paid</td><td>{inr(b.brought)}</td></tr></>}
          </tbody>
        </table>
        <div className="pb-total"><span>{b.status === 'paid' ? 'Total · paid' : 'Total to pay'}</span><b>{inr(b.total)}</b></div>
        {b.status === 'paid'
          ? <p className="pb-paid">Paid by {MODE[b.mode] || b.mode} on {day(b.paidAt)}. Thank you.</p>
          : r.upi && <p className="pb-note"><b>Pay by UPI</b> to {r.upi}. Put the bill number in the note.</p>}
        <footer className="pb-foot"><span className="pb-made"><LogoMark size={16} tone="mono" />Made in Regidesk from the mess marks and chits for {month}.</span>{r.pmc && <span>PMC: {r.pmc}</span>}</footer>
      </article>
    </main>
  );
}
