// A guest's own invitation page, from the link in their WhatsApp: the function, and their reply (Coming or
// Not coming, how many, a guest room). No sign-in; the link's random token is the key, at this unit's address only.
import { notFound, redirect } from 'next/navigation';
import { currentPlace } from '../../../lib/request.js';
import { invitePage } from '../../../lib/invites.js';
import Reply from './Reply.jsx';
import '../../invite.css';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Invitation · Regidesk', robots: { index: false } };

export default async function Invitation({ params }) {
  const place = await currentPlace();
  const { token } = await params;
  if (place.kind === 'moved') redirect(`https://${place.to}/i/${encodeURIComponent(token)}`);
  if (place.kind !== 'unit') notFound();
  const p = await invitePage(place.unit, token);
  if (!p) notFound();
  return (
    <main className="wrap"><div className="inv-page" style={{ '--tint': place.unit.tint || '#0F6B47' }}>
      <div className="inv-card">
        <span className="inv-kick">{p.unitName}</span>
        {p.hostLine && <p className="inv-host">{p.hostLine}</p>}
        <h1>{p.title}</h1>
        <b>{p.when}</b>
        <span className="inv-where">{[p.venue, p.dress && `Dress: ${p.dress}`].filter(Boolean).join(' · ')}</span>
      </div>
      {p.cancelled ? <p className="inv-note">This function has been cancelled. We are sorry for the change.</p>
        : <Reply token={token} p={p} />}
    </div></main>
  );
}
