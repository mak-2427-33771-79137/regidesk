// The platform's front page (regidesk.in): what Regidesk does and how a unit joins.
import './landing.css';
import { Logo, LogoMark } from './Logo.jsx';

const ROWS = [
  ['Room 1', [[8, 30, 'Lt Col Naresh', 'c'], [44, 26, 'Maj Bajwa', 'c']]],
  ['Room 2', [[18, 64, 'Lt Gen J. Negi', 'c']]],
  ['Room 3', [[56, 30, 'Capt Thapa', 'r']]],
  ['VIP Suite', [[0, 24, 'Brig Menon', 'c']]],
];
const FEATURES = [
  ['Book from the phone', 'Officers ask for a guest room in under a minute and see at once which rooms are free.'],
  ['The CO approves', 'Approvers give the room or decline with a reason. Reserve rooms stay with the CO.'],
  ['Mess staff know today', 'Arrivals, departures, bills and tonight’s occupancy, ready to paste in the WhatsApp group.'],
  ['Sign in with WhatsApp', 'No passwords. A code on WhatsApp, and the phone stays signed in.'],
];

export default function Landing() {
  return (
    <main className="ld">
      <header className="ld-top">
        <span className="ld-brand"><LogoMark size={28} tone="reverse" />Regidesk</span>
        <a className="ld-top-cta" href="/signup">Register your unit</a>
      </header>
      <section className="ld-hero">
        <div className="ld-copy">
          <p className="ld-kicker">FOR EVERY UNIT</p>
          <h1>Guest rooms, booked from the phone and approved by the CO.</h1>
          <p className="ld-lede">One place for officers, approvers and mess staff. Each unit gets its own web address, its own rooms and its own people.</p>
          <div className="ld-ctas">
            <a className="primary btn-link ld-btn" href="/signup">Register your unit</a>
            <span className="ld-note">Free while in early use</span>
          </div>
        </div>
        <div className="ld-stage" aria-hidden="true">
          <div className="ld-card">
            <div className="ld-card-head"><b>21 Sikh</b><span>18 – 31 Dec</span></div>
            {ROWS.map(([room, stays], i) => (
              <div className="ld-row" key={room} style={{ '--i': i }}>
                <span>{room}</span>
                <div className="ld-lane">{stays.map(([l, w, who, k]) => <em key={who} className={k} style={{ left: `${l}%`, width: `${w}%` }}>{who}</em>)}</div>
              </div>
            ))}
          </div>
          <div className="ld-chip ld-chip-a">✓ Approved by Col R. Singh</div>
          <div className="ld-chip ld-chip-b">Arrived 1930h · Room 1</div>
        </div>
      </section>
      <section className="ld-features">
        {FEATURES.map(([h, p], i) => <article key={h} style={{ '--i': i }}><h3>{h}</h3><p>{p}</p></article>)}
      </section>
      <section className="ld-how">
        <h2>How a unit joins</h2>
        <ol>
          <li><b>Register</b><span>Your unit’s name and address. Your mobile is checked on WhatsApp.</span></li>
          <li><b>Set up</b><span>As Super Admin, add the guest rooms and your people.</span></li>
          <li><b>Go live</b><span>Officers sign in at your unit’s address and start booking.</span></li>
        </ol>
        <a className="primary btn-link ld-btn" href="/signup">Register your unit</a>
      </section>
      <footer className="ld-foot"><Logo height={24} /></footer>
    </main>
  );
}
