// A guest's own page to ask for a guest room, from the link an officer sent on WhatsApp. No sign-in; the link's
// random token is the key, at this unit's address only. Once sent, the page shows the request and its state.
import { notFound, redirect } from 'next/navigation';
import { currentPlace } from '../../../lib/request.js';
import { stayPage } from '../../../lib/stayinvite.js';
import AskStay from './AskStay.jsx';
import '../../invite.css';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Ask for a guest room · Regidesk', robots: { index: false } };

export default async function Stay({ params }) {
  const place = await currentPlace();
  const { token } = await params;
  if (place.kind === 'moved') redirect(`https://${place.to}/s/${encodeURIComponent(token)}`);
  if (place.kind !== 'unit') notFound();
  const p = await stayPage(place.unit, token);
  if (!p) notFound();
  return (
    <main className="wrap"><div className="inv-page" style={{ '--tint': place.unit.tint || '#0F6B47' }}>
      <div>
        <span className="inv-kick" style={{ color: '#8A6A12' }}>{p.place}</span>
        <h1 className="stay-h1">Ask for a guest room</h1>
        <p className="muted">{p.invitedBy ? `${p.invitedBy} invited you.` : ''} The mess confirms on WhatsApp.</p>
      </div>
      <AskStay token={token} p={p} />
    </div></main>
  );
}
